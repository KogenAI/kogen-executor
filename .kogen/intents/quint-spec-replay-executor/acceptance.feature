Feature: Replay Claude Code execution and cancellation against Quint
  Background:
    Given quint-spec-replay-executor: Quint exports the lifecycle traces
    When quint-spec-replay-executor: the Claude Code conformance test is compiled

  Scenario: Closed session refuses rounds
    Then quint-spec-replay-executor: the native test agrees with these ordered Quint observations
      | path       | action | feedback | result | detail                         | launches | live  |
      | closedTest | close  |          | ok     |                                | 0        | false |
      | closedTest | round  |          | error  | the executor session is closed | 0        | false |
    Then quint-spec-replay-executor: the native test rejects these different outcomes
      | path       | step | field    | replacement         |
      | closedTest | 2    | detail   | a different refusal |
      | closedTest | 2    | launches | 1                   |

  Scenario: Failed session refuses rounds
    Then quint-spec-replay-executor: the native test agrees with these ordered Quint observations
      | path       | action | feedback | result | detail                                                    | launches | live  |
      | failedTest | crash  |          | error  |                                                           | 1        | false |
      | failedTest | round  | continue | error  | the executor session cannot continue after a failed round | 1        | false |
    Then quint-spec-replay-executor: the native test rejects these different outcomes
      | path       | step | field  | replacement         |
      | failedTest | 2    | detail | a different refusal |

  Scenario: Later round needs feedback
    Then quint-spec-replay-executor: the native test agrees with these ordered Quint observations
      | path         | action | feedback | result | detail                                                    | launches | live  |
      | feedbackTest | finish |          | ok     |                                                           | 1        | false |
      | feedbackTest | round  |          | error  | round 2 needs Kogen's feedback                            | 1        | false |
      | feedbackTest | round  | continue | error  | the executor session cannot continue after a failed round | 1        | false |
    Then quint-spec-replay-executor: the native test rejects these different outcomes
      | path         | step | field  | replacement         |
      | feedbackTest | 2    | detail | a different refusal |

  Scenario: Close during a live round
    Then quint-spec-replay-executor: the native test agrees with these ordered Quint observations
      | path          | action | feedback | result  | detail | launches | live  |
      | liveCloseTest | begin  |          | pending |        | 1        | true  |
      | liveCloseTest | close  |          | error   |        | 1        | false |
    Then quint-spec-replay-executor: the native test rejects these different outcomes
      | path          | step | field  | replacement |
      | liveCloseTest | 1    | live   | false       |
      | liveCloseTest | 2    | result | ok          |
      | liveCloseTest | 2    | live   | true        |

  Scenario: Replay is checked
    Then quint-spec-replay-executor: the native test rejects these missing paths
      | path          | remove    |
      | closedTest    | trace     |
      | failedTest    | trace     |
      | feedbackTest  | trace     |
      | liveCloseTest | trace     |
      | feedbackTest  | last step |
    Then quint-spec-replay-executor: the native test rejects these different outcomes
      | path         | step | field  | replacement         |
      | feedbackTest | 3    | detail | a different refusal |
    Then quint-spec-replay-executor: the normal Go test inputs have the same Quint states
