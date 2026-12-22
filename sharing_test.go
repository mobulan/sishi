package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image/png"
	"net"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestPhoneRoundTrip(t *testing.T) {
	a := newApp(t.TempDir(), false)
	defer a.share.close()
	ln, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	if e = a.servePhone("127.0.0.1", ln, time.Minute, ""); e != nil {
		t.Fatal(e)
	}
	info := a.share.status()
	link, e := url.Parse(info["link"].(string))
	if e != nil || link.RawQuery != "" || !strings.HasPrefix(link.Fragment, "pair=") || !a.share.active() {
		t.Fatal("bad pairing link")
	}
	token := strings.TrimPrefix(link.Fragment, "pair=")
	if len(token) < 40 {
		t.Fatal("unexpected token size")
	}
	image, e := base64.StdEncoding.DecodeString(strings.TrimPrefix(info["qr"].(string), "data:image/png;base64,"))
	if e != nil {
		t.Fatal(e)
	}
	if cfg, e := png.DecodeConfig(bytes.NewReader(image)); e != nil || cfg.Width != 300 || cfg.Height != 300 {
		t.Fatal("bad QR image")
	}
	client := http.Client{Timeout: 2 * time.Second}
	base := "http://" + ln.Addr().String()
	call := func(path, body, key string, status int) map[string]any {
		t.Helper()
		method := "GET"
		if body != "" {
			method = "POST"
		}
		req, e := http.NewRequest(method, base+path, strings.NewReader(body))
		if e != nil {
			t.Fatal(e)
		}
		req.Header.Set("X-Sishi", key)
		req.Header.Set(bookHeader, "../")
		req.Header.Set("Origin", base)
		resp, e := client.Do(req)
		if e != nil {
			t.Fatal("phone listener not reachable")
		}
		defer resp.Body.Close()
		if resp.StatusCode != status {
			t.Fatalf("%s got %d, want %d", path, resp.StatusCode, status)
		}
		var doc map[string]any
		if status == 200 {
			if e = json.NewDecoder(resp.Body).Decode(&doc); e != nil {
				t.Fatal(e)
			}
		}
		return doc
	}
	call("/api/book", "", "", 401)
	call("/api/book", "", "local", 401)
	call("/api/backups", "", token, 404)
	call("/api/books", "", token, 404)
	if doc := call("/api/book", "", token, 200); doc["local"] != false || doc["version"] != "empty" {
		t.Fatal("bad initial snapshot")
	}
	body := `{"version":"empty","book":{"schema":1,"base":"2024-01-01","name":"sample","cashGroup":"cash","cash":0,"threshold":0.09,"rf":0,"groups":[{"id":"cash","name":"cash","target":1}],"assets":[],"archive":[],"plans":[],"events":[],"prices":[]}}`
	version := call("/api/book", body, token, 200)["version"].(string)
	local, e := a.store.Load()
	if e != nil || local.Version != version {
		t.Fatal("local and phone versions diverged")
	}
	if doc := call("/api/book?version="+version, "", token, 200); doc["book"] != nil || doc["version"] != version {
		t.Fatal("unchanged book sent again")
	}
	call("/api/book", body, token, 409)
	a.share.close()
	if a.share.active() {
		t.Fatal("share still open")
	}
	if resp, e := client.Get(base + "/"); e == nil {
		resp.Body.Close()
		t.Fatal("expected a closed listener")
	}
}
