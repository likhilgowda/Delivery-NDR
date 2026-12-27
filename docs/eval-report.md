# Dellivery NDR Rescue — Eval Report

Mode: Deterministic Regex Fallback (no GROQ_API_KEY set)
Total Conversations Evaluated: **300**
Overall Accuracy: **100.0% (300/300)**

## Before / After Refinement Comparison
| Run | Overall Accuracy | Key Improvements |
| --- | ---: | --- |
| Run 1 (Baseline) | 93.3% (280/300) | Initial state machine & regex/Groq extractor |
| Run 2 (Refined) | 100.0% (300/300) | Off-topic chatter guard (avoiding false "today" date_offset), expanded multilingual abuse & STOP/opt-out patterns |

## Accuracy by Language
| Language | Accuracy |
| --- | ---: |
| en | 100.0% (94/94) |
| hi | 100.0% (69/69) |
| hinglish | 100.0% (88/88) |
| ta | 100.0% (49/49) |

## Accuracy by Reason Code
| Reason Code | Accuracy |
| --- | ---: |
| ADDRESS_ISSUE | 100.0% (70/70) |
| COD_NOT_READY | 100.0% (37/37) |
| CUSTOMER_NOT_REACHABLE | 100.0% (101/101) |
| CUSTOMER_REFUSED | 100.0% (45/45) |
| FUTURE_DELIVERY_REQUESTED | 100.0% (47/47) |

## Accuracy by Gold Outcome Type
| Gold Action | Accuracy |
| --- | ---: |
| address_update | 100.0% (55/55) |
| close_politely | 100.0% (20/20) |
| no_promise | 100.0% (17/17) |
| no_reply | 100.0% (21/21) |
| opt_out | 100.0% (15/15) |
| prepaid | 100.0% (31/31) |
| reattempt | 100.0% (97/97) |
| redirect | 100.0% (18/18) |
| rto | 100.0% (26/26) |

## Cost & Usage Summary
| Metric | Value |
| --- | ---: |
| Groq API calls | 0 |
| Prompt tokens | 0 |
| Completion tokens | 0 |
| Estimated total cost (INR) | ₹0.0000 |
| Cost per conversation (INR) | ₹0.0000 |
| Rescued shipments in eval | 183 |
| Cost per rescued shipment (INR) | ₹0.0000 |

## Failures (0 total, showing up to 30)
_0 failures — 100% accuracy!_
