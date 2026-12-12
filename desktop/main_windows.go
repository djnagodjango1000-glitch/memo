package main

import (
	_ "embed"
	"errors"
	"net"
	"net/http"
	"os"
	"time"

	"fyne.io/systray"
	"golang.org/x/sys/windows"
)

//go:embed tray.ico
var trayIcon []byte

func main() {
	err := run(serveInTray)
	if err == nil {
		return
	}
	if errors.Is(err, errPortUnavailable) {
		// A second launch opens another tab in the running app.
		if awaitRunningDesktop() {
			openBrowser("http://localhost:" + port)
			return
		}
		showMessage("ポート " + port + " が使用中です。旧版の黒いウィンドウやこのポートを使用しているアプリを閉じてから起動してください。")
	} else {
		showMessage("綴りを起動できませんでした。\n\n" + err.Error())
	}
	os.Exit(1)
}

func serveInTray(server *http.Server, listener net.Listener, origin string) error {
	var serveErr error
	serverDone := make(chan struct{})
	go func() {
		serveErr = server.Serve(listener)
		close(serverDone)
	}()

	systray.Run(func() {
		systray.SetIcon(trayIcon)
		systray.SetTooltip("綴り")
		systray.SetOnTapped(func() { go openBrowser(origin) })
		open := systray.AddMenuItem("綴りを開く", "ブラウザで綴りを開く")
		quit := systray.AddMenuItem("終了", "綴りを終了する")
		go openBrowser(origin)
		go func() {
			for {
				select {
				case <-open.ClickedCh:
					go openBrowser(origin)
				case <-quit.ClickedCh:
					systray.Quit()
					return
				case <-serverDone:
					systray.Quit()
					return
				}
			}
		}()
	}, nil)

	_ = server.Close()
	<-serverDone
	if errors.Is(serveErr, http.ErrServerClosed) {
		return nil
	}
	return serveErr
}

func awaitRunningDesktop() bool {
	client := &http.Client{
		Transport:     &http.Transport{DisableKeepAlives: true},
		Timeout:       250 * time.Millisecond,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	url := "http://127.0.0.1:" + port + statusPath
	for range 5 {
		resp, err := client.Get(url)
		if err == nil {
			resp.Body.Close()
			return resp.StatusCode == http.StatusNoContent && resp.Header.Get(desktopHeader) == "1"
		}
		time.Sleep(75 * time.Millisecond)
	}
	return false
}

func openBrowser(origin string) {
	if err := windows.ShellExecute(0, windows.StringToUTF16Ptr("open"), windows.StringToUTF16Ptr(origin), nil, nil, windows.SW_SHOWNORMAL); err != nil {
		showMessage("ブラウザのアドレス欄に " + origin + " を入力してください。")
	}
}

func showMessage(message string) {
	const iconWarning = 0x30
	_, _ = windows.MessageBox(0, windows.StringToUTF16Ptr(message), windows.StringToUTF16Ptr("綴り"), iconWarning)
}
