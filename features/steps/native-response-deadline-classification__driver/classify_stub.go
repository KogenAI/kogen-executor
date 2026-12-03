//go:build ignore

package main

import "time"

// classify is the do-nothing form the step builds while agent has no ClassifyResponseFailure:
// the error stays as the native round returned it.
func classify(err error, budget time.Duration, attempts []map[string]any) error {
	return err
}
