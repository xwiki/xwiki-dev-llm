## What to look for: tests that miss errors

Behaviour that users depend on, and that could break without any test failing.

The proof is a change to the code, wrong for users and that a developer could make by accident, with which all the tests of the extension that you can run still pass. Give the change as a diff, and the command that passed. First check that the module's tests run and pass without it, and that they fail with a change that they should notice: a test that does not run proves nothing. Functional tests that need a browser cannot run here: read the ones that go through the code you changed, and leave the finding out when one of them would fail.

Think of what matters: a right that is no longer checked, a value that is no longer escaped, a wrong result with an empty, missing or unusual value, a failure of another server that is hidden, data that is lost. Coverage alone is not a finding, nor is a test that could be written better. Read `kb/testing/` in the plugin's knowledge base for which kind of test should cover it, and say it in the issue.
