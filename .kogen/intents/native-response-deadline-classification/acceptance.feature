Feature: Native response deadline classification
  This feature drives a native session against a model-free local Messages stream fixture with a test clock and the fixed ten minute Build and Review response budget. A first round succeeds and saves the transcript and a candidate file; a second round then fails in one of four ways, and the failure is classified with the attempt records the round emitted.

  Background:
    Given native-response-deadline-classification: the budget adapter, the loop session and the driver source are present

  Scenario: Absolute deadline while streaming
    When native-response-deadline-classification: the second native round streams progress until the absolute budget ends it
    Then native-response-deadline-classification: the failure is provider/unavailable with exit 4 and a budget of 600000 ms
    And native-response-deadline-classification: exactly 1 request was sent for the failed round
    And native-response-deadline-classification: the saved transcript and the candidate file are unchanged and the session resumes to a completed round
    And native-response-deadline-classification: the failure exposes a machine-readable cause and its message names the 10 minute absolute response deadline
    And native-response-deadline-classification: the failure keeps late stream timing with positive stream bytes, a null first parsed delta and end reason "budget"

  Scenario: Absolute deadline while silent
    When native-response-deadline-classification: the second native round stays silent until the absolute budget ends it
    Then native-response-deadline-classification: the failure is provider/unavailable with exit 4 and a budget of 600000 ms
    And native-response-deadline-classification: exactly 1 request was sent for the failed round
    And native-response-deadline-classification: the saved transcript and the candidate file are unchanged and the session resumes to a completed round
    And native-response-deadline-classification: the failure exposes a machine-readable cause and its message names the 10 minute absolute response deadline
    And native-response-deadline-classification: the failure keeps zero stream bytes, a null first parsed delta and end reason "budget"

  Scenario: Idle response
    When native-response-deadline-classification: the second native round delivers one progress event and then goes idle
    Then native-response-deadline-classification: the failure is provider/unavailable with exit 4 and a budget of 600000 ms
    And native-response-deadline-classification: exactly 3 requests were sent for the failed round
    And native-response-deadline-classification: the saved transcript and the candidate file are unchanged and the session resumes to a completed round
    And native-response-deadline-classification: the failure exposes a machine-readable cause and its message does not name the absolute response deadline
    And native-response-deadline-classification: the failure keeps positive stream bytes, a null first parsed delta and end reason "idle"

  Scenario: Transport failure
    When native-response-deadline-classification: the second native round loses its connection after the response headers
    Then native-response-deadline-classification: the failure is provider/unavailable with exit 4 and a budget of 600000 ms
    And native-response-deadline-classification: exactly 3 requests were sent for the failed round
    And native-response-deadline-classification: the saved transcript and the candidate file are unchanged and the session resumes to a completed round
    And native-response-deadline-classification: the failure exposes a machine-readable cause and its message does not name the absolute response deadline
    And native-response-deadline-classification: the failure keeps zero stream bytes, a null first parsed delta and end reason "transport"

  Scenario: The outcomes are distinguishable and a successful call is unchanged
    When native-response-deadline-classification: all four failing rounds and a successful round have run
    Then native-response-deadline-classification: the successful round completed with 1 request, the budget stayed 600000 ms and classifying no error returned no error
    And native-response-deadline-classification: the two absolute-budget outcomes share one cause and differ in stream bytes, and idle and transport have causes different from it and from each other
