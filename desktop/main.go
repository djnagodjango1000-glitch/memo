package main

import (
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

var port = "3000"

const statusPath = "/_tsuzuri_desktop"
const desktopHeader = "X-Tsuzuri-Desktop"

var errPortUnavailable = errors.New("desktop port unavailable")

func run(serve func(*http.Server, net.Listener, string) error) error {
	host, address := "localhost:"+port, "127.0.0.1:"+port
	origin := "http://" + host
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	dist, err := os.OpenRoot(filepath.Join(filepath.Dir(exe), "dist"))
	if err != nil {
		return errors.New("dist フォルダーが見つかりません。ZIPをすべて展開してください。")
	}
	defer dist.Close()

	assets := dist.FS()
	index, err := fs.Stat(assets, "index.html")
	if err != nil || !index.Mode().IsRegular() {
		return errors.New("dist/index.html が見つかりません。ZIPをすべて展開してください。")
	}

	listener, err := net.Listen("tcp4", address)
	if err != nil {
		return fmt.Errorf("%w: %v", errPortUnavailable, err)
	}
	defer listener.Close()

	server := &http.Server{
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       30 * time.Second,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !strings.EqualFold(r.Host, host) && r.Host != address {
				http.Error(w, "Invalid host", http.StatusBadRequest)
				return
			}
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				w.Header().Set("Allow", "GET, HEAD")
				http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
				return
			}

			if r.URL.Path == statusPath {
				w.Header().Set(desktopHeader, "1")
				w.Header().Set("Cache-Control", "no-store")
				w.WriteHeader(http.StatusNoContent)
				return
			}

			name := strings.TrimPrefix(r.URL.Path, "/")
			if name == "" {
				name = "index.html"
			}
			if !fs.ValidPath(name) {
				http.NotFound(w, r)
				return
			}
			file, err := dist.Open(name)
			if err != nil {
				http.NotFound(w, r)
				return
			}
			defer file.Close()
			info, err := file.Stat()
			if err != nil || !info.Mode().IsRegular() {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("X-Content-Type-Options", "nosniff")
			switch filepath.Ext(name) {
			case ".js":
				w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
			case ".webmanifest":
				w.Header().Set("Content-Type", "application/manifest+json")
			}
			http.ServeContent(w, r, name, info.ModTime(), file)
		}),
	}

	return serve(server, listener, origin)
}
