package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestRequests(t *testing.T) {
	a := newApp(t.TempDir(), false)
	host := "127.0.0.1:17652"
	handler := a.handler(host, "local", time.Time{})
	run := func(h http.Handler, addr, route, secret, origin string, want int) {
		req := httptest.NewRequest("GET", "http://"+addr+route, nil)
		req.Header.Set("X-Sishi", secret)
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != want {
			t.Errorf("%s => %d, want %d", route, w.Code, want)
		}
	}
	run(handler, host, "/api/book", "local", "", 200)
	run(handler, host, "/api/series?key=unknown&mode=cache", "local", "", 400)
	run(handler, host, "/api/series?key=f161725&mode=cache", "local", "", 200)
	run(handler, host, "/api/book", "", "", 401)
	run(handler, host, "/api/book", "local", "http://example.org", 403)
	run(handler, "example.org", "/api/book", "local", "", 403)
	remote := a.handler(host, "temporary", time.Now().Add(time.Minute))
	run(remote, host, "/api/book", "local", "", 401)
	run(remote, host, "/api/book", "temporary", "", 200)
	run(remote, host, "/api/share", "temporary", "", 404)
	run(a.handler(host, "temporary", time.Now().Add(-time.Minute)), host, "/api/book", "temporary", "", 401)
	run(handler, host, "/data/book.json", "local", "", 404)
	for _, body := range []string{"{}", `{"version":"empty","book":null}`, "bad"} {
		req := httptest.NewRequest("POST", "http://"+host+"/api/book", strings.NewReader(body))
		req.Header.Set("X-Sishi", "local")
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != 400 {
			t.Error("invalid write", w.Code)
		}
	}
}
