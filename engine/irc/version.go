package irc

import (
	"runtime"
	"sync"
)

// SourceURL is what Boson answers a CTCP SOURCE with.
const SourceURL = "https://github.com/boson-chat/boson"

// The release the host app is (client/package.json's version), set by the
// desktop app and the web build before any connection. It goes in the
// CTCP VERSION reply.
var appVersion struct {
	sync.Mutex
	v string
}

// SetAppVersion sets the release named in the CTCP VERSION reply.
func SetAppVersion(v string) {
	appVersion.Lock()
	appVersion.v = v
	appVersion.Unlock()
}

// ctcpVersion is the CTCP VERSION reply: "Boson 0.109.0 (macOS) -
// https://boson.chat". Without a release set (the engine run on its own,
// tests): "Boson (macOS) - https://boson.chat".
func ctcpVersion() string {
	appVersion.Lock()
	v := appVersion.v
	appVersion.Unlock()
	name := "Boson"
	if v != "" && v != "0.0.0-dev" {
		name += " " + v
	}
	return name + " (" + platformName(runtime.GOOS, runtime.GOARCH) + ") - https://boson.chat"
}

// platformName names the platform the way people do.
func platformName(goos, goarch string) string {
	switch {
	case goarch == "wasm":
		return "web"
	case goos == "darwin":
		return "macOS"
	case goos == "ios":
		return "iOS"
	case goos == "android":
		return "Android"
	case goos == "windows":
		return "Windows"
	case goos == "linux":
		return "Linux"
	case goos == "freebsd":
		return "FreeBSD"
	case goos == "openbsd":
		return "OpenBSD"
	}
	return goos
}
