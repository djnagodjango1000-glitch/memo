package main

import (
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

var port = "3000"

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		if runtime.GOOS == "windows" {
			fmt.Fprintln(os.Stderr, "Press Enter to close.")
			fmt.Scanln()
		}
		os.Exit(1)
	}
}

func run() error {
	host, address := "localhost:"+port, "127.0.0.1:"+port
	origin := "http://" + host
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	dist, err := os.OpenRoot(filepath.Join(filepath.Dir(exe), "dist"))
	if err != nil {
		return errors.New("The dist folder is missing. Extract the entire ZIP first.")
	}
	defer dist.Close()

	assets := dist.FS()
	index, err := fs.Stat(assets, "index.html")
	if err != nil || !index.Mode().IsRegular() {
		return errors.New("dist/index.html is missing. Extract the entire ZIP first.")
	}

	listener, err := net.Listen("tcp4", address)
	if err != nil {
		return fmt.Errorf("Could not start %s. If Tsuzuri is already running, open that address. Otherwise free port %s and try again.\n%w", origin, port, err)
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

	fmt.Printf("Tsuzuri: %s\nKeep this window open while using Tsuzuri.\n", origin)
	if runtime.GOOS == "windows" {
		rundll := filepath.Join(os.Getenv("SystemRoot"), "System32", "rundll32.exe")
		if err := exec.Command(rundll, "url.dll,FileProtocolHandler", origin).Start(); err != nil {
			fmt.Printf("Open %s in your browser.\n", origin)
		}
	}
	return server.Serve(listener)
}
