package main

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"sishi/internal/disk"
)

func TestDAVBridge(t *testing.T) {
	var data []byte
	var locked, folder bool
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, password, ok := r.BasicAuth()
		if !ok || user != "user" || password != "fake" || r.Header.Get("X-Sishi") != "" {
			t.Error("unexpected credentials")
		}
		switch r.Method + " " + r.URL.Path {
		case "MKCOL /dav/SiShi/":
			if folder {
				w.WriteHeader(405)
				return
			}
			folder = true
			w.WriteHeader(201)
		case "MKCOL /dav/SiShi/writing-v1/":
			if locked {
				w.WriteHeader(405)
				return
			}
			locked = true
			w.WriteHeader(201)
		case "GET /dav/SiShi/ledger-v1.bin":
			if !folder {
				w.WriteHeader(409)
				return
			}
			if data == nil {
				w.WriteHeader(404)
				return
			}
			w.Header().Set("ETag", `"abc"`)
			_, _ = w.Write(data)
		case "PUT /dav/SiShi/ledger-v1.bin":
			if !locked {
				t.Error("unlocked PUT")
			}
			data, _ = io.ReadAll(r.Body)
			w.WriteHeader(201)
		case "DELETE /dav/SiShi/writing-v1/":
			if !locked {
				t.Error("not our lock")
			}
			locked = false
			w.WriteHeader(204)
		case "GET /redirect/SiShi/ledger-v1.bin":
			http.Redirect(w, r, "/wrong", 302)
		default:
			t.Error("unexpected upstream request", r.Method, r.URL)
			w.WriteHeader(400)
		}
	}))
	defer srv.Close()
	client := srv.Client()
	client.CheckRedirect = webdavClient.CheckRedirect
	handler := davHandler(client)
	payload := bytes.Repeat([]byte{1}, 80)
	request := func(root, base string, want int) *httptest.ResponseRecorder {
		req := httptest.NewRequest("POST", "/api/webdav", bytes.NewReader(payload))
		req.Header.Set("X-Sishi-Root", root)
		req.Header.Set("X-Sishi-Base", base)
		req.SetBasicAuth("user", "fake")
		rec := httptest.NewRecorder()
		handler(rec, req)
		if rec.Code != want {
			t.Fatalf("got %d, want %d", rec.Code, want)
		}
		return rec
	}
	request("http://localhost", "", 400)
	request("https://user:password@localhost", "", 400)
	request(srv.URL+"/redirect", "", 502)
	root := srv.URL + "/dav"
	request(root, "", 404)
	request(root, "empty", 204)
	first := disk.Hash(payload)
	payload[0] = 2
	request(root, "empty", 412)
	request(root, first, 204)
	request(root, first, 412)
	result := request(root, "", 200)
	if result.Header().Get("X-Sishi-Tag") != `"abc"` || !bytes.Equal(result.Body.Bytes(), payload) {
		t.Error("incorrect DAV response")
	}
}

func TestDAVFileLockPut204(t *testing.T) {
	files := map[string][]byte{}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case "MKCOL":
			w.WriteHeader(201)
		case "PUT":
			b, _ := io.ReadAll(r.Body)
			files[r.URL.Path] = b
			if strings.HasSuffix(r.URL.Path, ".tmp") {
				w.WriteHeader(204)
				return
			}
			w.WriteHeader(200)
		case "MOVE":
			dst := strings.TrimPrefix(r.Header.Get("Destination"), srvURL(r))
			if _, exists := files[dst]; exists {
				w.WriteHeader(412)
				return
			}
			files[dst] = files[r.URL.Path]
			delete(files, r.URL.Path)
			w.WriteHeader(201)
		case "GET":
			b, ok := files[r.URL.Path]
			if !ok {
				w.WriteHeader(404)
				return
			}
			_, _ = w.Write(b)
		case "DELETE":
			delete(files, r.URL.Path)
			w.WriteHeader(204)
		default:
			w.WriteHeader(405)
		}
	}))
	defer srv.Close()
	client := srv.Client()
	client.CheckRedirect = webdavClient.CheckRedirect
	req := httptest.NewRequest("POST", "/api/webdav", bytes.NewReader(bytes.Repeat([]byte{7}, 64)))
	req.Header.Set("X-Sishi-Root", srv.URL+"/dav")
	req.Header.Set("X-Sishi-Base", "empty")
	req.SetBasicAuth("u", "p")
	rec := httptest.NewRecorder()
	davHandler(client)(rec, req)
	if rec.Code != 204 {
		t.Fatalf("got %d, want 204", rec.Code)
	}
	if len(files) != 1 || files["/dav/SiShi/ledger-v1.bin"] == nil {
		t.Fatalf("unexpected files: %v", files)
	}
}
func srvURL(r *http.Request) string { return "https://" + r.Host }

func TestDAVNotShared(t *testing.T) {
	a := newApp(t.TempDir(), false)
	for _, secret := range []string{"local", "pair"} {
		req := httptest.NewRequest("POST", "http://localhost/api/webdav", nil)
		req.Header.Set("X-Sishi", secret)
		rec := httptest.NewRecorder()
		a.handler("localhost", secret, time.Now().Add(time.Hour)).ServeHTTP(rec, req)
		if (secret == "local" && rec.Code != 400) || (secret == "pair" && rec.Code != 405 && rec.Code != 404) {
			t.Errorf("unexpected route status %d", rec.Code)
		}
	}
}
