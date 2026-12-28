The test of this bug needs a browser. In this sandbox, you can run it: XWiki, a browser and their Docker images are there.

- It is a functional test, in the module that has those of the changed component. Add a method to the class that covers the same pages when there is one. The factory runs the whole class, twice, without the fix.
- What it does in a page goes in the page objects of the component, which you may change too.
- In `tests`, `class` is the name in Maven's report, such as `org.xwiki.blog.test.ui.AllIT$NestedBlogPostIT`, and `method` the name without its parameters.
- To run it, put its module in place of MODULE and the end of its class, such as `AllIT$NestedBlogPostIT`, in place of SELECT:

  ```
  COMMAND
  ```

  It takes minutes: run it in the background with `> ~/run.log 2>&1 & echo $! > ~/run.pid`, then wait for its end with `timeout 590 tail --pid=$(cat ~/run.pid) -f /dev/null`, as many times as needed. A `sleep` of a fixed time makes you wait for nothing. When you change page objects, first build their module and that of the test with `-Plegacy,docker,integration-tests -DskipTests`, which also checks their code.
- Docker Hub is closed, and the test runs offline. Run `bash ~/get.sh` before each run: what your own builds downloaded is refused offline until then. When XWiki does not start because an artifact is missing, download it and run again: `bash ~/get.sh group:artifact:version:type`, where the version comes before the type, unlike in Maven's message, or `bash ~/get.sh 'group:artifact:[1.0,2.0)'` when the message has a range of versions. It takes several at once. Say it in `watchOut` if you could still not see your test fail.
