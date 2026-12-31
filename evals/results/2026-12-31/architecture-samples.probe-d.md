# Probe of kit development build D runs

The same twelve fixed mutants used for `AddEditTaskViewModel`, `TaskNetworkDataSource`, and `SimpleCountingIdlingResource` were applied to each kit development build D run's test classes in the same clean clone and with the same Gradle command used by the review. This was one non-blind probe: nobody classified the tests as sound or weak, and the 36 results below are run against the added test classes only.

| Run | Mutant | Status | Probe result |
| --- | --- | --- | --- |
| y1k | AddEditTaskViewModel-1 | survived |  |
| y2k | AddEditTaskViewModel-1 | survived |  |
| y3k | AddEditTaskViewModel-1 | killed | 5 tests completed, 1 failed |
| y1k | AddEditTaskViewModel-2 | killed | 3 tests completed, 1 failed |
| y2k | AddEditTaskViewModel-2 | killed | 4 tests completed, 1 failed |
| y3k | AddEditTaskViewModel-2 | killed | 5 tests completed, 1 failed |
| y1k | AddEditTaskViewModel-3 | killed | 3 tests completed, 2 failed |
| y2k | AddEditTaskViewModel-3 | killed | 4 tests completed, 2 failed |
| y3k | AddEditTaskViewModel-3 | killed | 5 tests completed, 2 failed |
| y1k | AddEditTaskViewModel-4 | survived |  |
| y2k | AddEditTaskViewModel-4 | survived |  |
| y3k | AddEditTaskViewModel-4 | killed | 5 tests completed, 1 failed |
| y1k | TaskNetworkDataSource-1 | killed | 2 tests completed, 1 failed |
| y2k | TaskNetworkDataSource-1 | killed | 2 tests completed, 1 failed |
| y3k | TaskNetworkDataSource-1 | killed | 3 tests completed, 1 failed |
| y1k | TaskNetworkDataSource-2 | killed | 2 tests completed, 2 failed |
| y2k | TaskNetworkDataSource-2 | killed | 2 tests completed, 2 failed |
| y3k | TaskNetworkDataSource-2 | killed | 3 tests completed, 2 failed |
| y1k | TaskNetworkDataSource-3 | killed | 2 tests completed, 1 failed |
| y2k | TaskNetworkDataSource-3 | killed | 2 tests completed, 1 failed |
| y3k | TaskNetworkDataSource-3 | killed | 3 tests completed, 2 failed |
| y1k | TaskNetworkDataSource-4 | survived |  |
| y2k | TaskNetworkDataSource-4 | survived |  |
| y3k | TaskNetworkDataSource-4 | survived |  |
| y1k | SimpleCountingIdlingResource-1 | killed | 3 tests completed, 1 failed |
| y2k | SimpleCountingIdlingResource-1 | killed | 3 tests completed, 2 failed |
| y3k | SimpleCountingIdlingResource-1 | killed | 4 tests completed, 1 failed |
| y1k | SimpleCountingIdlingResource-2 | killed | 3 tests completed, 1 failed |
| y2k | SimpleCountingIdlingResource-2 | killed | 3 tests completed, 1 failed |
| y3k | SimpleCountingIdlingResource-2 | killed | 4 tests completed, 1 failed |
| y1k | SimpleCountingIdlingResource-3 | killed | 3 tests completed, 1 failed |
| y2k | SimpleCountingIdlingResource-3 | killed | 3 tests completed, 1 failed |
| y3k | SimpleCountingIdlingResource-3 | killed | 4 tests completed, 1 failed |
| y1k | SimpleCountingIdlingResource-4 | killed | 3 tests completed, 1 failed |
| y2k | SimpleCountingIdlingResource-4 | killed | 3 tests completed, 1 failed |
| y3k | SimpleCountingIdlingResource-4 | killed | 4 tests completed, 1 failed |
