package irc

import (
	"runtime"
	"testing"
	"time"

	"github.com/lrstanley/girc"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// CTCP VERSION and SOURCE name Boson, not the IRC library it's built on.
func TestClient_CTCPVersionAndSourceNameBoson(t *testing.T) {
	SetAppVersion("1.2.3")
	t.Cleanup(func() { SetAppVersion("") })
	c := newTestClient(t)
	c.sendq.begin()
	for _, cmd := range []string{"VERSION", "SOURCE"} {
		c.girc.RunHandlers(&girc.Event{
			Command: girc.PRIVMSG,
			Source:  &girc.Source{Name: "bob", Ident: "b", Host: "h"},
			Params:  []string{"tester", "\x01" + cmd + "\x01"},
		})
	}
	var got []string
	require.Eventually(t, func() bool {
		c.sendq.mu.Lock()
		defer c.sendq.mu.Unlock()
		got = got[:0]
		for _, q := range c.sendq.queues[classDroppable] {
			got = append(got, q.ev.Params[1])
		}
		return len(got) == 2
	}, time.Second, time.Millisecond)
	assert.ElementsMatch(t, []string{
		"\x01VERSION Boson 1.2.3 (" + platformName(runtime.GOOS, runtime.GOARCH) + ") - https://boson.chat\x01",
		"\x01SOURCE https://github.com/boson-chat/boson\x01",
	}, got)
}

func TestCTCPVersionWithoutARelease(t *testing.T) {
	for _, v := range []string{"", "0.0.0-dev"} {
		SetAppVersion(v)
		assert.Equal(t, "Boson ("+platformName(runtime.GOOS, runtime.GOARCH)+") - https://boson.chat", ctcpVersion())
	}
}

func TestPlatformName(t *testing.T) {
	for _, c := range []struct{ goos, goarch, want string }{
		{"js", "wasm", "web"},
		{"darwin", "arm64", "macOS"},
		{"ios", "arm64", "iOS"},
		{"android", "arm64", "Android"},
		{"windows", "amd64", "Windows"},
		{"linux", "amd64", "Linux"},
		{"freebsd", "amd64", "FreeBSD"},
		{"plan9", "amd64", "plan9"},
	} {
		assert.Equal(t, c.want, platformName(c.goos, c.goarch), c.goos+"/"+c.goarch)
	}
}
