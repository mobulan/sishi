package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"sishi/internal/disk"
)

// Only the loopback UI can choose an HTTPS WebDAV directory. Don't follow
// redirects with credentials or forward upstream cookies or challenges.
func davDirectory(raw string) (string, bool) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
		return "", false
	}
	return strings.TrimRight(u.String(), "/") + "/SiShi/", true
}

func davError(status int) int {
	if status < 400 {
		return 502
	}
	return status
}

const davBook = "ledger-v1.bin"
const davLock = "writing-v1/"
const davFileLock = "writing-v1.lock"
const davLimit = 16 << 20

var davBase = regexp.MustCompile("^(empty|[a-f0-9]{64})$")

func davHandler(client *http.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		auth, base := r.Header.Get("Authorization"), r.Header.Get("X-Sishi-Base")
		_, _, ok := r.BasicAuth()
		root, valid := davDirectory(r.Header.Get("X-Sishi-Root"))
		if !valid || !ok || len(auth) > 2048 || (base != "" && !davBase.MatchString(base)) {
			w.WriteHeader(400)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 55*time.Second)
		defer cancel()
		call := func(ctx context.Context, method, path string, body []byte, tag string) (int, []byte, string) {
			req, err := http.NewRequestWithContext(ctx, method, root+path, bytes.NewReader(body))
			if err != nil {
				return 400, nil, ""
			}
			req.Header.Set("Authorization", auth)
			req.Header.Set("Cache-Control", "no-cache")
			if method == "MOVE" {
				req.Header.Set("Destination", root+davFileLock)
				req.Header.Set("Overwrite", "F")
			}
			if tag != "" {
				req.Header.Set("If-None-Match", tag)
			}
			if body != nil {
				req.Header.Set("Content-Type", "application/octet-stream")
			}
			res, err := client.Do(req)
			if err != nil {
				return 502, nil, ""
			}
			defer res.Body.Close()
			if res.StatusCode >= 300 && res.StatusCode < 400 && res.StatusCode != 304 {
				return 502, nil, ""
			}
			if method != "GET" || res.StatusCode != 200 {
				return res.StatusCode, nil, ""
			}
			data, err := io.ReadAll(io.LimitReader(res.Body, davLimit+1))
			if err != nil || len(data) > davLimit {
				return 502, nil, ""
			}
			return 200, data, res.Header.Get("ETag")
		}
		w.Header().Set("X-Sishi-Dav", "1")
		w.Header().Set("Content-Type", "application/octet-stream")
		if base == "" {
			status, data, tag := call(ctx, "GET", davBook, nil, r.Header.Get("X-Sishi-Tag"))
			if status == 409 {
				// A missing parent can produce 409. Only a subsequent 404
				// permits the client to initialize a new journal.
				dir, _, _ := call(ctx, "MKCOL", "", nil, "")
				if dir != 201 && dir != 405 {
					w.WriteHeader(davError(dir))
					return
				}
				status, data, tag = call(ctx, "GET", davBook, nil, "")
			}
			if tag != "" {
				w.Header().Set("X-Sishi-Tag", tag)
			}
			w.WriteHeader(status)
			if status == 200 {
				_, _ = w.Write(data)
			}
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, davLimit+1))
		if err != nil || len(body) > davLimit || len(body) < 48 {
			w.WriteHeader(400)
			return
		}
		remove := func(path string) int {
			cleanup, stop := context.WithTimeout(context.Background(), 10*time.Second)
			defer stop()
			code, _, _ := call(cleanup, "DELETE", path, nil, "")
			return code
		}
		// Servers that report success for duplicate MKCOL cannot lock by
		// directory creation. Use a file MOVE with Overwrite: F instead.
		lock := davLock
		status, _, _ := call(ctx, "MKCOL", "", nil, "")
		if status == 201 {
			status, _, _ = call(ctx, "MKCOL", "", nil, "")
		}
		switch status {
		case 201:
			lock = davFileLock
			temp := "lock-" + rand.Text() + ".tmp"
			status, _, _ = call(ctx, "PUT", temp, []byte(rand.Text()), "")
			if status != 200 && status != 201 && status != 204 {
				w.WriteHeader(davError(status))
				return
			}
			status, _, _ = call(ctx, "MOVE", temp, nil, "")
			if status != 201 {
				remove(temp)
				if status == 409 || status == 412 {
					status = 423
				}
			}
		case 405:
			status, _, _ = call(ctx, "MKCOL", lock, nil, "")
			if status == 405 {
				status = 423
			}
		}
		if status != 201 {
			w.WriteHeader(davError(status))
			return
		}
		write := func() int {
			status, old, _ := call(ctx, "GET", davBook, nil, "")
			if status != 404 && status != 200 {
				return davError(status)
			}
			if (status == 404 && base != "empty") || (status == 200 && disk.Hash(old) != base) {
				return 412
			}
			status, _, _ = call(ctx, "PUT", davBook, body, "")
			if status != 200 && status != 201 && status != 204 {
				return davError(status)
			}
			status, stored, _ := call(ctx, "GET", davBook, nil, "")
			if status != 200 || !bytes.Equal(body, stored) {
				return 502
			}
			return 204
		}
		status = write()
		// A closed tab must not strand the lock.
		if code := remove(lock); code != 204 && code != 200 {
			status = 423
		}
		w.WriteHeader(status)
	}
}

var webdavClient = &http.Client{
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

var webdav = davHandler(webdavClient)
