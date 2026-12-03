//go:build ignore

package main

import (
	"time"

	"github.com/KogenAI/kogen-executor/agent"
)

// classify applies the classification the step builds once agent defines ClassifyResponseFailure.
func classify(err error, budget time.Duration, attempts []map[string]any) error {
	return agent.ClassifyResponseFailure(err, budget, attempts)
}
