package main

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"net"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	qrcode "github.com/skip2/go-qrcode"
)

type sharing struct {
	sync.Mutex
	srv                *http.Server
	ip, link, qr, book string
	until              time.Time
	timer              *time.Timer
}

func ips() []string {
	out := []string{}
	interfaces, _ := net.Interfaces()
	for _, i := range interfaces {
		if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagLoopback != 0 {
			continue
		}
		addresses, _ := i.Addrs()
		for _, a := range addresses {
			ip, _, err := net.ParseCIDR(a.String())
			if err == nil && ip.To4() != nil && ip.IsPrivate() && !slices.Contains(out, ip.String()) {
				out = append(out, ip.String())
			}
		}
	}
	slices.SortStableFunc(out, func(a, b string) int {
		score := func(v string) int {
			if strings.HasPrefix(v, "192.168.") {
				return 0
			}
			if strings.HasPrefix(v, "10.") {
				return 1
			}
			return 2
		}
		return score(a) - score(b)
	})
	return out
}
func (s *sharing) status() map[string]any {
	s.Lock()
	defer s.Unlock()
	return map[string]any{"ips": ips(), "active": s.srv != nil, "book": s.book, "ip": s.ip, "link": s.link, "qr": s.qr, "until": s.until.In(time.Local).Format("15:04")}
}
func (s *sharing) closeLocked() {
	if s.timer != nil {
		s.timer.Stop()
		s.timer = nil
	}
	if s.srv != nil {
		_ = s.srv.Close()
		s.srv = nil
	}
	s.link = ""
	s.qr = ""
	s.ip = ""
}
func (s *sharing) close() { s.Lock(); defer s.Unlock(); s.closeLocked() }
func (s *sharing) active() bool {
	s.Lock()
	defer s.Unlock()
	return s.srv != nil && time.Now().Before(s.until)
}
func (s *sharing) sharedBook() (string, bool) {
	s.Lock()
	defer s.Unlock()
	if s.srv == nil || !time.Now().Before(s.until) {
		return "", false
	}
	return s.book, true
}
func (a *app) openShare(ip, book string) error {
	if !slices.Contains(ips(), ip) {
		return errors.New("未找到可用的局域网地址，请检查 Wi-Fi")
	}
	ln, e := net.Listen("tcp4", net.JoinHostPort(ip, "0"))
	if e != nil {
		return errors.New("局域网监听失败，请检查网络或更换网卡")
	}
	return a.servePhone(ip, ln, 2*time.Hour, book)
}

// The listener is already bound to a single selected interface. Tests can
// exercise the same lifecycle on loopback without exposing a user's network.
func (a *app) servePhone(ip string, ln net.Listener, ttl time.Duration, book string) error {
	s := &a.share
	s.Lock()
	defer s.Unlock()
	secret := rand.Text() + rand.Text()
	link := "http://" + ln.Addr().String() + "/#pair=" + secret
	png, e := qrcode.Encode(link, qrcode.Medium, 300)
	if e != nil {
		_ = ln.Close()
		return e
	}
	s.closeLocked()
	s.until = time.Now().Add(ttl)
	s.book = book
	srv := server(a.bookHandler(ln.Addr().String(), secret, s.until, book))
	s.ip = ip
	s.link = link
	s.qr = "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)
	s.srv = srv
	s.timer = time.AfterFunc(time.Until(s.until), func() {
		s.Lock()
		defer s.Unlock()
		if s.srv == srv {
			s.closeLocked()
		}
	})
	go func() { _ = srv.Serve(ln) }()
	return nil
}
