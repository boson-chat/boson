// Command wailsbsd writes a copy of the Wails module (the version desktop/go.mod
// requires) that builds for FreeBSD with Wails' own Linux backend: GTK 4 +
// WebKitGTK 6.0, which FreeBSD ships (x11-toolkits/gtk40,
// www/webkit2-gtk@60). Wails has no FreeBSD target of its own.
//
// It's a mechanical port, redone from the module cache on every build so a
// Wails upgrade carries it along:
//
//   - build constraints: every `linux` term becomes `(linux || freebsd)`, and
//     a file named *_linux.go (which the file name alone restricts to Linux)
//     is renamed *_linuxbsd.go with that constraint written out instead
//   - cgo directives: `#cgo linux …` lines also apply to freebsd
//   - the few runtime.GOOS == "linux" checks in shared code (listed in
//     goosEdits) also accept "freebsd"; each must still be found, so an
//     upgrade that moves one fails here instead of silently diverging
//   - two maps keyed by GOOS (accelerator labels, the default window event
//     mapping) get a "freebsd" entry copying "linux"
//
// Nothing in the backend itself is Linux-only enough to need more: /proc,
// inotify and epoll aren't used; D-Bus (notifications, the tray, the
// portal) is optional at runtime and works on FreeBSD's dbus package; the
// syscalls used (Pipe2, Flock) exist on FreeBSD.
//
// The FreeBSD build points the wails module at the copy with a -modfile
// replace (desktop/scripts/package.sh); no other build sees it.
//
// Usage (from desktop/): go run ./scripts/wailsbsd -out <dir>
package main

import (
	"bytes"
	"flag"
	"fmt"
	"go/build/constraint"
	"io/fs"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

const wailsModule = "github.com/wailsapp/wails/v3"

// Copied from the module: what the app's imports reach, and the licence.
var copyPaths = []string{"go.mod", "go.sum", "LICENSE", "pkg", "internal"}

// GOOS checks in shared (untagged) files, each of which must match exactly
// `count` times. Keyed by the path inside the module.
type edit struct {
	old, new string
	count    int
}

var goosEdits = map[string][]edit{
	"pkg/application/webview_window.go": {
		{`case "linux":`, `case "linux", "freebsd":`, 2},
		{`runtime.GOOS == "linux" &&`, `(runtime.GOOS == "linux" || runtime.GOOS == "freebsd") &&`, 1},
	},
	"pkg/application/environment_manager.go": {
		{`runtime.GOOS != "linux"`, `runtime.GOOS != "linux" && runtime.GOOS != "freebsd"`, 1},
	},
	"pkg/application/system.go": {
		{`case "darwin", "windows", "linux":`, `case "darwin", "windows", "linux", "freebsd":`, 1},
		// PlatformLinux: the GTK backend, which FreeBSD runs too.
		{`return runtime.GOOS == "linux"`, `return runtime.GOOS == "linux" || runtime.GOOS == "freebsd"`, 1},
	},
	"internal/fileexplorer/fileexplorer.go": {
		{`case "darwin", "linux":`, `case "darwin", "linux", "freebsd":`, 1},
	},
}

// New files: GOOS-keyed tables that need a freebsd entry.
var extraFiles = map[string]string{
	"pkg/application/freebsd_port.go": `//go:build freebsd

package application

// Written by desktop/scripts/wailsbsd: FreeBSD uses the Linux key labels.
func init() { modifierStringMap["freebsd"] = modifierStringMap["linux"] }
`,
	"pkg/events/freebsd_port.go": `//go:build freebsd

package events

// Written by desktop/scripts/wailsbsd: FreeBSD runs the Linux (GTK) backend.
func init() { defaultWindowEventMapping["freebsd"] = defaultWindowEventMapping["linux"] }
`,
}

var knownArch = map[string]bool{
	"386": true, "amd64": true, "arm": true, "arm64": true, "loong64": true, "mips": true,
	"mipsle": true, "mips64": true, "mips64le": true, "ppc64": true, "ppc64le": true,
	"riscv64": true, "s390x": true, "wasm": true,
}

var cgoLine = regexp.MustCompile(`^(\s*#cgo\s+)([^:]*?)(\s+)(CFLAGS|CPPFLAGS|CXXFLAGS|FFLAGS|LDFLAGS|pkg-config):`)

func main() {
	log.SetFlags(0)
	log.SetPrefix("wailsbsd: ")
	out := flag.String("out", "", "directory to write the ported module to (replaced)")
	flag.Parse()
	if *out == "" {
		log.Fatal("usage: go run ./scripts/wailsbsd -out <dir>")
	}

	src, version := moduleDir()
	if err := os.RemoveAll(*out); err != nil {
		log.Fatal(err)
	}
	for _, p := range copyPaths {
		if err := copyTree(filepath.Join(src, p), filepath.Join(*out, p)); err != nil {
			log.Fatal(err)
		}
	}

	var renamed, retagged, cgo int
	err := filepath.WalkDir(*out, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasSuffix(path, "_test.go") {
			return err
		}
		// Go and C sources (the GTK glue is partly linux_cgo.c).
		if ext := filepath.Ext(path); ext != ".go" && ext != ".c" {
			return nil
		}
		r, t, c, err := portFile(path)
		renamed += r
		retagged += t
		cgo += c
		return err
	})
	if err != nil {
		log.Fatal(err)
	}

	edits := 0
	for rel, es := range goosEdits {
		path := filepath.Join(*out, rel)
		b, err := os.ReadFile(path)
		if err != nil {
			log.Fatal(err)
		}
		for _, e := range es {
			if n := bytes.Count(b, []byte(e.old)); n != e.count {
				log.Fatalf("%s: %q found %d times, want %d: Wails changed, update goosEdits", rel, e.old, n, e.count)
			}
			b = bytes.ReplaceAll(b, []byte(e.old), []byte(e.new))
			edits += e.count
		}
		if err := os.WriteFile(path, b, 0o644); err != nil {
			log.Fatal(err)
		}
	}
	for rel, body := range extraFiles {
		if err := os.WriteFile(filepath.Join(*out, rel), []byte(body), 0o644); err != nil {
			log.Fatal(err)
		}
	}
	unreviewedGOOS(*out)

	fmt.Printf("wailsbsd: %s@%s → %s: %d files renamed, %d constraints widened, %d cgo directives, %d GOOS checks\n",
		wailsModule, version, *out, renamed, retagged, cgo, edits)
}

// moduleDir: the module cache copy of the Wails version desktop/go.mod uses.
func moduleDir() (dir, version string) {
	if err := exec.Command("go", "mod", "download", wailsModule).Run(); err != nil {
		log.Fatalf("go mod download %s: %v", wailsModule, err)
	}
	b, err := exec.Command("go", "list", "-m", "-f", "{{.Dir}} {{.Version}}", wailsModule).Output()
	if err != nil {
		log.Fatalf("go list -m %s: %v", wailsModule, err)
	}
	f := strings.Fields(string(b))
	if len(f) != 2 || f[0] == "" {
		log.Fatalf("go list -m %s: %q", wailsModule, b)
	}
	return f[0], f[1]
}

// portFile widens one file's build constraints and cgo directives, renaming
// it when its name restricts it to Linux.
func portFile(path string) (renamed, retagged, cgo int, err error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return 0, 0, 0, err
	}
	base := filepath.Base(path)
	newBase, nameLinux := unLinuxName(base)

	var outLines []string
	var expr constraint.Expr
	changed := false
	header := true
	for _, line := range strings.Split(string(b), "\n") {
		if header {
			trim := strings.TrimSpace(line)
			// Build lines only count before the package clause (Go) or
			// the first non-comment line (C).
			if strings.HasPrefix(trim, "package ") || strings.HasPrefix(trim, "#") {
				header = false
			}
			if constraint.IsGoBuild(trim) {
				e, perr := constraint.Parse(trim)
				if perr != nil {
					return 0, 0, 0, fmt.Errorf("%s: %v", path, perr)
				}
				expr = e
				continue // rewritten below, at the top
			}
			if constraint.IsPlusBuild(trim) {
				changed = true // dropped: the //go:build line governs
				continue
			}
		}
		if m := cgoLine.FindStringSubmatch(line); m != nil {
			if opts, ok := widenCgoOpts(m[2]); ok {
				line = m[1] + opts + line[len(m[1])+len(m[2]):]
				cgo++
				changed = true
			}
		}
		outLines = append(outLines, line)
	}

	if expr != nil {
		if w, ok := widen(expr); ok {
			expr = w
			retagged++
			changed = true
		}
	}
	if nameLinux {
		bsd := &constraint.OrExpr{X: &constraint.TagExpr{Tag: "linux"}, Y: &constraint.TagExpr{Tag: "freebsd"}}
		if expr == nil {
			expr = bsd
		} else {
			expr = &constraint.AndExpr{X: bsd, Y: expr}
		}
		renamed++
		changed = true
	}
	if !changed {
		return 0, 0, 0, nil
	}

	body := strings.Join(outLines, "\n")
	if expr != nil {
		body = "//go:build " + expr.String() + "\n\n" + strings.TrimLeft(body, "\n")
	}
	dst := filepath.Join(filepath.Dir(path), newBase)
	if dst != path {
		if _, err := os.Stat(dst); err == nil {
			return 0, 0, 0, fmt.Errorf("%s: %s already exists", path, newBase)
		}
		if err := os.Remove(path); err != nil {
			return 0, 0, 0, err
		}
	}
	return renamed, retagged, cgo, os.WriteFile(dst, []byte(body), 0o644)
}

// unLinuxName: x_linux.go → x_linuxbsd.go, x_linux_amd64.c →
// x_linuxbsd_amd64.c (name-based GOOS constraints only look at the last
// one or two _ parts).
func unLinuxName(base string) (string, bool) {
	ext := filepath.Ext(base)
	stem := strings.TrimSuffix(base, ext)
	parts := strings.Split(stem, "_")
	n := len(parts)
	switch {
	case n >= 2 && parts[n-1] == "linux":
		parts[n-1] = "linuxbsd"
	case n >= 3 && parts[n-2] == "linux" && knownArch[parts[n-1]]:
		parts[n-2] = "linuxbsd"
	default:
		return base, false
	}
	return strings.Join(parts, "_") + ext, true
}

// widen replaces each `linux` tag with `(linux || freebsd)`.
func widen(e constraint.Expr) (constraint.Expr, bool) {
	switch x := e.(type) {
	case *constraint.TagExpr:
		if x.Tag == "linux" {
			return &constraint.OrExpr{X: x, Y: &constraint.TagExpr{Tag: "freebsd"}}, true
		}
		return x, false
	case *constraint.NotExpr:
		w, ok := widen(x.X)
		return &constraint.NotExpr{X: w}, ok
	case *constraint.AndExpr:
		a, ok1 := widen(x.X)
		b, ok2 := widen(x.Y)
		return &constraint.AndExpr{X: a, Y: b}, ok1 || ok2
	case *constraint.OrExpr:
		a, ok1 := widen(x.X)
		b, ok2 := widen(x.Y)
		return &constraint.OrExpr{X: a, Y: b}, ok1 || ok2
	}
	return e, false
}

// widenCgoOpts: in `#cgo <opts> FLAGS:`, opts are space-separated
// alternatives of comma-joined terms; each alternative naming linux gets a
// freebsd twin (`linux,!android` → `linux,!android freebsd,!android`).
func widenCgoOpts(opts string) (string, bool) {
	alts := strings.Fields(opts)
	var add []string
	for _, a := range alts {
		terms := strings.Split(a, ",")
		hit := false
		for i, t := range terms {
			if t == "linux" {
				terms[i] = "freebsd"
				hit = true
			}
		}
		if hit {
			add = append(add, strings.Join(terms, ","))
		}
	}
	if len(add) == 0 {
		return opts, false
	}
	return strings.Join(append(alts, add...), " "), true
}

// unreviewedGOOS warns about other shared files that compare GOOS with
// "linux", so a Wails upgrade that adds one gets looked at.
func unreviewedGOOS(root string) {
	for _, dir := range []string{"pkg/application", "pkg/events", "internal/assetserver", "internal/fileexplorer", "internal/runtime"} {
		entries, _ := os.ReadDir(filepath.Join(root, dir))
		for _, e := range entries {
			name := e.Name()
			rel := dir + "/" + name
			if !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") || strings.Contains(name, "linux") || goosEdits[rel] != nil {
				continue
			}
			b, _ := os.ReadFile(filepath.Join(root, rel))
			if bytes.Contains(b, []byte(`GOOS == "linux"`)) || bytes.Contains(b, []byte(`GOOS != "linux"`)) || bytes.Contains(b, []byte(`case "linux"`)) {
				log.Printf("warning: %s compares GOOS with \"linux\"; review it and add it to goosEdits", rel)
			}
		}
	}
}

func copyTree(src, dst string) error {
	return filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, path)
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		return os.WriteFile(target, b, 0o644) // the module cache is read-only
	})
}
