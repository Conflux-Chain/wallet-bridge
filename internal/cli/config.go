package cli

import (
	"flag"
	"fmt"
	"io"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/platform"
	"github.com/Conflux-Chain/wallet-bridge/internal/settings"
)

func runConfig(args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("config", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	dir := flags.String("data-dir", "", dataDirHelp)
	var timeout time.Duration
	flags.Func("session-idle-timeout", "Set a positive duration in whole milliseconds for newly approved Sessions (default 1h, e.g. 30m or 2h). Omit to display the current setting.", func(value string) error {
		var err error
		timeout, err = settings.ParseTimeout(value)
		return err
	})
	if code, done := parseFlags(flags, args, "Usage: wallet-bridge config [--session-idle-timeout <duration>] [--data-dir <absolute path>]", stdout, stderr); done {
		return code
	}
	if flags.NArg() != 0 {
		return unexpectedArguments(flags, stderr)
	}
	if *dir == "" {
		path, err := platform.DataDir()
		if err != nil {
			fmt.Fprintln(stderr, err)
			return 1
		}
		*dir = path
	}
	if timeout > 0 {
		if err := settings.SetSessionTimeout(*dir, timeout); err != nil {
			fmt.Fprintln(stderr, err)
			return 1
		}
		fmt.Fprintln(stdout, "Session idle timeout:", timeout)
		return 0
	}
	if err := platform.EnsurePrivateDir(*dir); err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	d, err := settings.SessionTimeout(*dir)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	fmt.Fprintln(stdout, "Session idle timeout:", d)
	return 0
}
