package cli

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"syscall"
	"text/tabwriter"

	"github.com/Conflux-Chain/wallet-bridge/internal/api"
	"github.com/Conflux-Chain/wallet-bridge/internal/client"
)

const activityUsage = "Usage: wallet-bridge activity list [--limit 1..50] [--after <cursor>] [--data-dir <absolute path>] [--json]"

func runActivity(args []string, deps Dependencies, stdout, stderr io.Writer) int {
	if len(args) == 0 || (len(args) == 1 && (args[0] == "--help" || args[0] == "-h")) {
		fmt.Fprintln(stdout, activityUsage)
		return 0
	}
	if args[0] != "list" {
		return unknownCommand(stderr, "activity", args[1:])
	}
	flags := flag.NewFlagSet("activity list", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	dir := flags.String("data-dir", "", dataDirHelp)
	asJSON := flags.Bool("json", false, outputJSONHelp)
	limit := flags.Int("limit", 50, "Maximum activities per page, from 1 to 50.")
	after := flags.String("after", "", "Use nextAfter from the previous page. By default, start with the newest requests.")
	if code, done := parseFlags(flags, args[1:], activityUsage, stdout, stderr); done {
		return code
	}
	if flags.NArg() != 0 {
		return unexpectedArguments(flags, stderr)
	}
	if deps.NewClient == nil {
		return commandError(stderr, *asJSON, nil, "Service client is unavailable")
	}
	c, err := deps.NewClient(*dir)
	if err != nil {
		return commandError(stderr, *asJSON, err, "Cannot connect to the local service")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	page, err := c.ListActivity(ctx, *limit, *after)
	if err != nil {
		var failure *client.Error
		if errors.As(err, &failure) && failure.Code == "bad_request" {
			return argumentError(stderr, *asJSON, failure.Message)
		}
		return commandError(stderr, *asJSON, err, "Cannot read activity history")
	}
	if err := writeActivity(stdout, *asJSON, page); err != nil {
		return commandError(stderr, *asJSON, &client.Error{Code: "output_error", Message: "Cannot write activity history"}, "")
	}
	return 0
}

func writeActivity(out io.Writer, asJSON bool, page api.ActivityListResponse) error {
	if asJSON {
		return json.NewEncoder(out).Encode(page)
	}
	if len(page.Activities) == 0 {
		_, err := fmt.Fprintln(out, "No wallet activity on this page.")
		return err
	}
	table := tabwriter.NewWriter(out, 0, 4, 2, ' ', 0)
	fmt.Fprintln(table, "CREATED AT\tKIND\tREQUEST ID\tSTATE\tCHAIN\tCLIENT")
	for _, row := range page.Activities {
		fmt.Fprintf(table, "%s\t%s\t%s\t%s\t%s\t%q\n", row.CreatedAt, row.Kind, row.ID, row.State, row.ChainID, row.ClientName)
	}
	if err := table.Flush(); err != nil {
		return err
	}
	if page.NextAfter != "" {
		_, err := fmt.Fprintf(out, "Next page: wallet-bridge activity list --after %s (use the same --data-dir)\n", page.NextAfter)
		return err
	}
	return nil
}
