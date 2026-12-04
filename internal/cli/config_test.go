//go:build windows || darwin

package cli

import (
	"bytes"
	"path/filepath"
	"strings"
	"testing"
)

func TestConfigSessionIdleTimeout(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "bridge")
	for _, tc := range []struct {
		args []string
		code int
		text string
	}{
		{nil, 0, "1h0m0s"},
		{[]string{"--session-idle-timeout", "2h"}, 0, "2h0m0s"},
		{[]string{"--session-idle-timeout", "0"}, 2, "positive duration"},
		{[]string{"--session-idle-timeout="}, 2, "positive duration"},
		{[]string{"--session-idle-timeout", "1ns"}, 2, "whole milliseconds"},
		{nil, 0, "2h0m0s"},
	} {
		var out, errs bytes.Buffer
		code := Run(append([]string{"config", "--data-dir", dir}, tc.args...), Dependencies{}, &out, &errs)
		if code != tc.code || !strings.Contains(out.String()+errs.String(), tc.text) {
			t.Fatalf("%v: %d %s%s", tc.args, code, &out, &errs)
		}
	}
}
