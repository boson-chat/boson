package main

import (
	"embed"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/boson-chat/boson/desktop/internal/selfupdate"
	"github.com/boson-chat/boson/engine/irc"
	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

// Build-time settings (go build -ldflags "-X main.apiBase=… -X main.devBuild=true").
var (
	// apiBase is the Boson API the proxy may reach (default: production).
	apiBase = ""
	// authBase is the auth service the proxy may reach (default: production,
	// https://auth.boson.chat).
	authBase = ""
	// directoryBase is the default network directory (default:
	// https://directory.boson.chat): full proxy access, like the API. The
	// user's other directories are added at runtime, read-only.
	directoryBase = ""
	// devBuild is "true" for dev and e2e builds: the API proxy may also reach
	// a local backend on any loopback port, and nothing checks for updates.
	devBuild = "false"
	// appVersion is the release this build is (client/package.json's version).
	appVersion = "0.0.0-dev"
	// youtubeWrapperOrigin is the https origin hosting the YouTube wrapper
	// (boson-chat/website's public/youtube-embed.*); empty uses the app's own loopback
	// copy. WebKit needs a real site for some videos (a loopback wrapper
	// still got the player's error).
	youtubeWrapperOrigin = "https://boson.chat"
)

func main() {
	platformEnv()
	// Started by an update (selfupdate.Relaunch): wait for the old copy to
	// exit, so the single-instance lock is ours.
	os.Args = append(os.Args[:1:1], selfupdate.WaitForRelaunch(os.Args[1:], 15*time.Second)...)
	dist, err := fs.Sub(assets, "frontend/dist")
	if err != nil {
		log.Fatal(err)
	}
	dataDir, err := appDataDir()
	if err != nil {
		log.Fatal(err)
	}
	// Dev builds' build-time environment (Android has no other).
	if devBuild == "true" {
		if err := applyDevEnv(devEnv, dataDir); err != nil {
			log.Printf("dev env: %v", err)
		}
	}
	// Dev and e2e builds may skip the OS keychain (BOSON_SECURE_STORE=derived),
	// so e2e runs never touch the real one.
	secureMode := ""
	if devBuild == "true" {
		secureMode = os.Getenv("BOSON_SECURE_STORE")
	}
	dev := devBuild == "true"
	e2e := dev && os.Getenv("BOSON_E2E") == "1"
	// The YouTube wrapper: boson.chat's (or -X main.youtubeWrapperOrigin=…;
	// empty for the app's own loopback copy). The e2e build always uses its
	// own: it stubs YouTube.
	youtubeWrapper := youtubeWrapperOrigin
	if e2e {
		youtubeWrapper = ""
	}
	links := NewLinksService(dev)
	if authBase == "" {
		authBase = defaultAuthBase
	}
	if directoryBase == "" {
		directoryBase = defaultDirectoryBase
	}
	api := NewApiService(apiBase, dev, authBase, directoryBase)
	api.TrustAuth(authBase)
	deepLinks := &DeepLinkService{}
	secure := NewSecureStore(dataDir, secureMode)
	if dev {
		// Which key protects the secure store (and why not the OS keychain).
		log.Printf("secure store: mode=%s data=%s", secure.modeReport(), dataDir)
	}
	irc.SetAppVersion(appVersion) // named in the CTCP VERSION reply
	engine := &EngineService{}
	spotify := NewSpotifyService()
	// iOS has no self-update (the renderer hides it); dev builds check only
	// a feed they're pointed at.
	updater := NewUpdaterService(appVersion, !dev && runtime.GOOS != "ios", links, dataDir)
	if feed := os.Getenv("BOSON_UPDATE_FEED"); dev && feed != "" {
		var keys []string
		if k := os.Getenv("BOSON_UPDATE_TEST_KEY"); k != "" {
			keys = append(keys, k)
		}
		if err := updater.useTestFeed(feed, keys...); err != nil {
			log.Fatal(err)
		}
		log.Printf("updater: test feed %s", feed)
		// A relaunch keeps the test profile (BOSON_DATA_DIR, …) and the feed.
		for _, e := range os.Environ() {
			if strings.HasPrefix(e, "BOSON_") {
				updater.relaunchEnv = append(updater.relaunchEnv, e)
			}
		}
		updater.autoApply = os.Getenv("BOSON_UPDATE_AUTOAPPLY") == "1"
	}
	// Dev builds: note each start (version, pid, data dir) for scripts that
	// check which copy is running (scripts/e2e-update-macos.sh).
	if path := os.Getenv("BOSON_START_LOG"); dev && path != "" {
		if f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600); err == nil {
			exe, _ := os.Executable()
			fmt.Fprintf(f, "started %s pid=%d data=%s exe=%s\n", appVersion, os.Getpid(), dataDir, exe)
			f.Close()
		}
	}
	notify := NewNotifyService(newPlatformNotifier())
	// One running app: a second launch (a boson:// click on Windows/Linux)
	// hands its args over and exits. Its args are untrusted input — parsed
	// strictly by the renderer (deep-link.ts). Off for e2e runs,
	// where parallel tests each run their own app.
	var single *application.SingleInstanceOptions
	if !e2e && !mobileOS {
		// Dev builds lock on their own id: they never hand over to (or block
		// on) an installed release.
		uniqueID := "chat.boson.app"
		if dev {
			uniqueID = "chat.boson.app.dev"
		}
		single = &application.SingleInstanceOptions{
			UniqueID:               uniqueID,
			OnSecondInstanceLaunch: func(d application.SecondInstanceData) { deepLinks.onSecondInstance(d.Args) },
		}
	}
	// One on-disk image cache for embeds, avatars, theme images and file
	// previews (imagecache.go), served at /_boson/img.
	branding := NewBrandingService(dev)
	images := NewImageCacheService(imageCacheDir(dataDir), filepath.Join(dataDir, "image-cache.json"), dev)
	images.useBranding(branding)
	services := []application.Service{
		application.NewService(engine),
		application.NewService(api),
		application.NewService(secure),
		application.NewService(NewUnfurlService(dev)),
		application.NewService(branding),
		application.NewService(images),
		application.NewService(spotify),
		application.NewService(NewThemesService(dataDir)),
		application.NewService(links),
		application.NewService(deepLinks),
		application.NewService(notify),
		application.NewService(updater),
		application.NewService(NewYouTubeService(dist, youtubeWrapper)),
		application.NewService(NewE2EService(dev, e2eTargets{links, deepLinks, api, engine, spotify, updater})),
	}
	// Voice channels (voice.go), "Sign in to <network>" discovery
	// (netauth.go) and file uploads (files.go), on desktop and phones.
	desktopServices, filesRoutes := voiceServices(dataDir, authBase, dev, api, images)
	services = append(services, desktopServices...)
	// "Sign in with …": the loopback redirect listener (sso.go). Desktop
	// only; phones would need a boson:// redirect instead.
	if !mobileOS {
		services = append(services, application.NewService(NewSSOService()))
	}
	app := application.New(application.Options{
		Name:        "Boson",
		Description: "Boson chat",
		Services:    services,
		Assets: application.AssetOptions{
			Handler: assetHandler(dist, filesRoutes, images),
		},
		SingleInstance: single,
		// iOS/Android own the process's signals; Wails' handlers crash there.
		DisableDefaultSignalHandler: mobileOS,
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
		// Used only by a server-mode build (-tags server), which serves the
		// app to a browser — how e2e tests drive it.
		Server: application.ServerOptions{
			Host: "127.0.0.1",
			Port: serverPort(),
		},
	})

	// A phone or tablet window is the screen; no size or minimum.
	width, height, minWidth, minHeight := 1280, 800, 900, 600
	if mobileOS {
		width, height, minWidth, minHeight = 0, 0, 0, 0
	}
	win := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:     "Boson",
		Width:     width,
		Height:    height,
		MinWidth:  minWidth,
		MinHeight: minHeight,
		// The renderer draws its own 32px title bar. On macOS the native
		// traffic lights stay, over it: the plain hidden style (no toolbar
		// inset) centres them in a 28px strip, close enough to ours — Wails
		// can't position them (wails#4227). Windows and Linux are frameless;
		// the renderer draws min/max/close there.
		Frameless: runtime.GOOS != "darwin",
		Mac: application.MacWindow{
			TitleBar: application.MacTitleBarHidden,
		},
		BackgroundColour: application.NewRGB(0x1a, 0x1b, 0x1e),
		URL:              "/",
	})

	deepLinks.attach(app, win, os.Args[1:])
	notify.win = win

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

// serverPort is BOSON_SERVER_PORT, for server-mode builds (default 8080).
func serverPort() int {
	if p, err := strconv.Atoi(os.Getenv("BOSON_SERVER_PORT")); err == nil && p > 0 {
		return p
	}
	return 8080
}

// appDataDir is where the app keeps its files (the secure store, themes):
// <user config dir>/Boson, e.g. ~/Library/Application Support/Boson.
func appDataDir() (string, error) {
	// Dev and e2e builds can point it elsewhere (a test profile).
	if dir := os.Getenv("BOSON_DATA_DIR"); dir != "" && devBuild == "true" {
		return dir, os.MkdirAll(dir, 0o700)
	}
	base, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(base, "Boson")
	return dir, os.MkdirAll(dir, 0o700)
}
