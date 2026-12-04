// Package settings stores user preferences shared by clients of a data directory.
package settings

import (
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/app"
	"github.com/Conflux-Chain/wallet-bridge/internal/platform"
)

const timeoutFile = "session-idle-timeout"

func ParseTimeout(value string) (time.Duration, error) {
	d, err := time.ParseDuration(value)
	if err != nil || d <= 0 || d%time.Millisecond != 0 {
		return 0, errors.New("session idle timeout must be a positive duration in whole milliseconds, e.g. 30m or 2h")
	}
	return d, nil
}

func SessionTimeout(dir string) (time.Duration, error) {
	f, err := platform.OpenPrivateRecord(filepath.Join(dir, timeoutFile))
	if errors.Is(err, os.ErrNotExist) {
		return app.SessionIdleLifetime, nil
	}
	if err != nil {
		return 0, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 65))
	if err != nil {
		return 0, err
	}
	if len(data) > 64 {
		return 0, errors.New("invalid session idle timeout file")
	}
	return ParseTimeout(strings.TrimSpace(string(data)))
}

func SetSessionTimeout(dir string, d time.Duration) error {
	if _, err := ParseTimeout(d.String()); err != nil {
		return err
	}
	if err := platform.EnsurePrivateDir(dir); err != nil {
		return err
	}
	tmp := filepath.Join(dir, ".session-timeout-"+rand.Text())
	f, err := platform.CreatePrivateFile(tmp)
	if err != nil {
		return err
	}
	defer os.Remove(tmp)
	if _, err = fmt.Fprintln(f, d); err == nil {
		err = f.Sync()
	}
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	return platform.CommitRecord(tmp, filepath.Join(dir, timeoutFile))
}
