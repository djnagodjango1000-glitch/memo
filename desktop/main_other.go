//go:build !windows

package main

import (
	"fmt"
	"net"
	"net/http"
	"os"
)

func main() {
	if err := run(func(server *http.Server, listener net.Listener, origin string) error {
		fmt.Println("Tsuzuri:", origin)
		return server.Serve(listener)
	}); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
