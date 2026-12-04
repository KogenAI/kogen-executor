module model {
  type State = {
    phase: str, round: int, op: str, feedback: str,
    result: str, detail: str, launches: int, live: bool
  }
  var state: State

  val closedDetail = "the executor session is closed"
  val failedDetail = "the executor session cannot continue after a failed round"
  val feedbackDetail = "round 2 needs Kogen's feedback"

  action init = state' = {
    phase: "ready", round: 0, op: "init", feedback: "",
    result: "", detail: "", launches: 0, live: false
  }

  action finish = all {
    state.phase == "ready", state.round == 0,
    state' = { ...state, round: 1, op: "finish", feedback: "",
               result: "ok", detail: "", launches: state.launches + 1 }
  }

  action crash = all {
    state.phase == "ready", state.round == 0,
    state' = { ...state, phase: "failed", round: 1, op: "crash", feedback: "",
               result: "error", detail: "", launches: state.launches + 1 }
  }

  action begin = all {
    state.phase == "ready", state.round == 0,
    state' = { ...state, phase: "running", round: 1, op: "begin", feedback: "",
               result: "pending", detail: "", launches: state.launches + 1, live: true }
  }

  // For a running session, the observation is after Close AND the outstanding Round's return.
  action close = all {
    state.phase != "closed",
    state' = { ...state, phase: "closed", op: "close", feedback: "", live: false,
               result: if (state.live) "error" else "ok", detail: "" }
  }

  action submitRound(feedback: str): bool = all {
    state.phase == "closed" or state.phase == "failed" or
      (state.phase == "ready" and state.round == 1 and feedback == ""),
    state' = { ...state, op: "round", feedback: feedback, result: "error",
      detail: if (state.phase == "closed") closedDetail
              else if (state.phase == "failed") failedDetail else feedbackDetail,
      round: if (state.phase == "ready") state.round + 1 else state.round,
      phase: if (state.phase == "ready") "failed" else state.phase }
  }

  action step = any {
    finish, crash, begin, close, submitRound(""), submitRound("continue")
  }

  val lifecycle = (state.live == (state.phase == "running")) and
    (state.launches == (if (state.round == 0) 0 else 1)) and
    (state.op != "round" or (state.result == "error" and state.detail != "" and not(state.live))) and
    (state.op != "close" or (state.phase == "closed" and not(state.live)))

  run closedTest = init.then(close).then(submitRound(""))
  run failedTest = init.then(crash).then(submitRound("continue"))
  run feedbackTest = init.then(finish).then(submitRound("")).then(submitRound("continue"))
  run liveCloseTest = init.then(begin).then(close)
}
