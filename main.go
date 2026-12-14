package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"time"

	"sishi/internal/disk"
	"sishi/internal/workbook"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		if !*headless {
			alert(err.Error())
		}
		os.Exit(1)
	}
}

var headless = flag.Bool("no-open", false, "不要自动打开默认浏览器")

func run() error {
	data := flag.String("data", "", "数据目录，默认为程序旁的 data")
	port := flag.Int("port", 17652, "本机端口，0 为自动选择")
	source := flag.String("import", "", "从原表初始化空账本后退出")
	dev := flag.Bool("dev", false, "开发模式，读取工作目录的 web 文件")
	flag.Parse()
	if *data == "" {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		*data = filepath.Join(filepath.Dir(exe), "data")
	}
	dir, e := filepath.Abs(*data)
	if e != nil {
		return e
	}
	if e = os.MkdirAll(dir, 0700); e != nil {
		return errors.New("无法创建本地数据目录，请将程序移至有写入权限的文件夹")
	}
	a := newApp(dir, *dev)
	if *source != "" {
		if snap, err := a.store.Load(); err != nil || snap.Version != "empty" {
			return errors.New("已有账本，未覆盖。请通过界面预览导入或指定新的空目录")
		}
		b, e := os.ReadFile(*source)
		if e != nil {
			return e
		}
		book, e := workbook.Parse(b)
		if e != nil {
			return e
		}
		book.Infer(context.Background(), a.prices)
		data, e := json.Marshal(book)
		if e != nil {
			return e
		}
		if _, e = a.store.Save(disk.Snapshot{Version: "empty", Book: data}, false); e != nil {
			return e
		}
		fmt.Println("导入成功，快照数", len(book.Archive), "期初", book.Base)
		for _, h := range book.Assets {
			fmt.Printf("%s %s 待补价 %t 最近十次相符 %d\n", h.Group, h.Kind, h.Pending, h.Matches)
		}
		return nil
	}
	address := "127.0.0.1:" + strconv.Itoa(*port)
	ln, e := net.Listen("tcp4", address)
	if e != nil {
		if !*headless && running(address, a.id) {
			return openBrowser("http://" + address + "/")
		}
		return fmt.Errorf("本机端口 %d 已被使用，请关闭旧程序或用 -port 指定其他端口", *port)
	}
	address = ln.Addr().String()
	srv := server(a.handler(address, "local", time.Time{}))
	a.last.Store(time.Now().Unix())
	stopped := make(chan error, 1)
	go func() { stopped <- srv.Serve(ln) }()
	uri := "http://" + address + "/"
	fmt.Println(uri)
	if !*headless {
		if err := openBrowser(uri); err != nil {
			alert("请用浏览器打开 " + uri)
		}
	}
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt)
	defer signal.Stop(sig)
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	defer a.share.close()
	for {
		select {
		case err := <-stopped:
			if errors.Is(err, http.ErrServerClosed) {
				return nil
			}
			return err
		case <-sig:
		case <-a.stop:
		case <-ticker.C:
			if *headless || a.share.active() || time.Now().Unix()-a.last.Load() < 1800 {
				continue
			}
		}
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		return srv.Shutdown(ctx)
	}
}
func running(host, id string) bool {
	client := http.Client{Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequest("GET", "http://"+host+"/api/ping", nil)
	if err != nil {
		return false
	}
	req.Header.Set("X-Sishi", "local")
	res, err := client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	var reply struct{ ID string }
	return json.NewDecoder(res.Body).Decode(&reply) == nil && reply.ID == id
}
