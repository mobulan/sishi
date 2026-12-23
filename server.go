package main

import (
	"crypto/subtle"
	"embed"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"sishi/internal/disk"
	"sishi/internal/market"
	"sishi/internal/workbook"
)

//go:embed web/*.mjs web/core/*.mjs web/*.css web/index.html web/icon.svg
var bundled embed.FS

type app struct {
	store  *disk.Store
	books  sync.Map
	prices *market.Client
	files  fs.FS
	id     string
	last   atomic.Int64
	stop   chan struct{}
	share  sharing
}

const release = "1.2.0"

func respond(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, code int, msg string) {
	respond(w, code, map[string]string{"error": msg})
}
func decode(r *http.Request, v any) error {
	d := json.NewDecoder(r.Body)
	if err := d.Decode(v); err != nil {
		return err
	}
	if d.Decode(new(any)) != io.EOF {
		return errors.New("多余内容")
	}
	return nil
}
func (a *app) handler(host, secret string, expires time.Time) http.Handler {
	return a.bookHandler(host, secret, expires, "")
}
func (a *app) bookHandler(host, secret string, expires time.Time, sharedID string) http.Handler {
	local := secret == "local"
	withStore := func(fn func(http.ResponseWriter, *http.Request, *disk.Store)) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			id := sharedID
			if local {
				id = r.Header.Get(bookHeader)
			}
			store := a.bookStore(id)
			if store == nil {
				fail(w, 404, "找不到该账本")
				return
			}
			fn(w, r, store)
		}
	}
	mux := http.NewServeMux()
	static := http.FileServer(http.FS(a.files))
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" && strings.HasSuffix(r.URL.Path, "/") {
			http.NotFound(w, r)
			return
		}
		if strings.HasSuffix(r.URL.Path, ".mjs") {
			w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		}
		static.ServeHTTP(w, r)
	})
	mux.HandleFunc("GET /api/ping", func(w http.ResponseWriter, r *http.Request) {
		respond(w, 200, map[string]any{"id": a.id, "app": release, "local": local})
	})
	mux.HandleFunc("GET /api/book", withStore(func(w http.ResponseWriter, r *http.Request, store *disk.Store) {
		s, e := store.Load()
		if e != nil && !errors.Is(e, disk.ErrDamaged) {
			fail(w, 500, "无法读取本机账本，请检查 data 文件夹")
			return
		}
		if r.URL.Query().Get("version") == s.Version {
			respond(w, 200, map[string]string{"version": s.Version})
			return
		}
		respond(w, 200, map[string]any{"version": s.Version, "book": s.Book, "local": local, "damaged": e != nil, "app": release, "storeID": a.id})
	}))
	mux.HandleFunc("POST /api/book", withStore(func(w http.ResponseWriter, r *http.Request, store *disk.Store) {
		var input struct {
			disk.Snapshot
			Repair bool
		}
		if decode(r, &input) != nil {
			fail(w, 400, "账本请求格式无效或体积过大")
			return
		}
		s, e := store.Save(input.Snapshot, local && input.Repair)
		switch {
		case errors.Is(e, disk.ErrConflict):
			fail(w, 409, e.Error())
		case errors.Is(e, disk.ErrDamaged):
			fail(w, 400, e.Error())
		case e != nil:
			fail(w, 500, "账本保存失败，请检查磁盘空间和写入权限")
		default:
			respond(w, 200, map[string]string{"version": s.Version})
		}
	}))
	mux.HandleFunc("GET /api/search", func(w http.ResponseWriter, r *http.Request) {
		list, e := a.prices.Search(r.Context(), r.URL.Query().Get("q"))
		if e != nil {
			fail(w, 400, e.Error())
			return
		}
		respond(w, 200, list)
	})
	mux.HandleFunc("GET /api/series", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if !market.ValidKey(q.Get("key")) {
			fail(w, 400, "行情代码格式无效")
			return
		}
		s, e := a.prices.SeriesFor(r.Context(), q.Get("key"), q.Get("mode"))
		if errors.Is(e, market.ErrCacheMiss) {
			respond(w, 200, map[string]bool{"cached": false})
			return
		}
		if e != nil {
			fail(w, 502, e.Error())
			return
		}
		respond(w, 200, s)
	})
	mux.HandleFunc("GET /api/quotes", func(w http.ResponseWriter, r *http.Request) {
		keys := strings.Split(r.URL.Query().Get("keys"), ",")
		if len(keys) > 50 {
			fail(w, 400, "单次最多 50 只标的")
			return
		}
		respond(w, 200, a.prices.Quotes(r.Context(), keys))
	})
	mux.HandleFunc("GET /api/minutes", func(w http.ResponseWriter, r *http.Request) {
		s, e := a.prices.Minutes(r.Context(), r.URL.Query().Get("key"))
		if e != nil {
			fail(w, 502, e.Error())
			return
		}
		respond(w, 200, s)
	})
	if local {
		mux.HandleFunc("GET /api/books", a.listBooks)
		mux.HandleFunc("POST /api/books", a.createBook)
		mux.HandleFunc("POST /api/books/delete", a.deleteBook)
		mux.HandleFunc("POST /api/webdav", webdav)
		mux.HandleFunc("POST /api/series", func(w http.ResponseWriter, r *http.Request) {
			var s market.Series
			if decode(r, &s) != nil || a.prices.Restore(s) != nil {
				fail(w, 400, "无法恢复此项行情")
				return
			}
			respond(w, 200, true)
		})
		mux.HandleFunc("POST /api/workbook", func(w http.ResponseWriter, r *http.Request) {
			b, e := io.ReadAll(io.LimitReader(r.Body, workbook.MaxFile+1))
			if e != nil {
				fail(w, 400, "工作簿无法读取")
				return
			}
			book, e := workbook.Parse(b)
			if e != nil {
				fail(w, 400, e.Error())
				return
			}
			book.Infer(r.Context(), a.prices)
			respond(w, 200, book)
		})
		mux.HandleFunc("GET /api/backups", withStore(func(w http.ResponseWriter, r *http.Request, store *disk.Store) {
			name := r.URL.Query().Get("name")
			if name == "" {
				respond(w, 200, store.List())
				return
			}
			v, e := store.Previous(name)
			if e != nil {
				fail(w, 400, "无法读取该版备份")
				return
			}
			respond(w, 200, v)
		}))
		mux.HandleFunc("GET /api/share", func(w http.ResponseWriter, r *http.Request) { respond(w, 200, a.share.status()) })
		mux.HandleFunc("POST /api/share", withStore(func(w http.ResponseWriter, r *http.Request, store *disk.Store) {
			var params struct {
				IP     string
				Enable bool
			}
			if decode(r, &params) != nil {
				fail(w, 400, "共享参数无效")
				return
			}
			if params.Enable {
				if err := a.openShare(params.IP, r.Header.Get(bookHeader)); err != nil {
					fail(w, 400, err.Error())
					return
				}
			} else {
				a.share.close()
			}
			respond(w, 200, a.share.status())
		}))
		mux.HandleFunc("POST /api/exit", func(w http.ResponseWriter, r *http.Request) {
			respond(w, 200, true)
			select {
			case a.stop <- struct{}{}:
			default:
			}
		})
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
		w.Header().Set("Cache-Control", "no-store")
		if r.Host != host || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != "http://"+host) {
			fail(w, 403, "仅允许从本机应用入口访问")
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			if (!local && time.Now().After(expires)) || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Sishi")), []byte(secret)) != 1 {
				fail(w, 401, "连接已失效，请在电脑上重新开启手机访问并扫码")
				return
			}
			a.last.Store(time.Now().Unix())
			r.Body = http.MaxBytesReader(w, r.Body, 18<<20)
		}
		mux.ServeHTTP(w, r)
	})
}
func newApp(dir string, dev bool) *app {
	files, _ := fs.Sub(bundled, "web")
	if dev {
		files = os.DirFS("web")
	}
	return &app{store: &disk.Store{Dir: dir}, prices: market.New(dir + "/market"), files: files, id: disk.Hash([]byte(dir))[:16], stop: make(chan struct{}, 1)}
}
func server(h http.Handler) *http.Server {
	return &http.Server{Handler: h, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 35 * time.Second, WriteTimeout: 90 * time.Second,
		IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
}
