This repository is too big to be built whole. Name with `-pl` the modules you change, and never build with `-am`: Maven takes the other ones from the snapshots that XWiki's CI publishes. After you change a module that another one of your build uses, name both in the same command.

Then look for the modules that use what you changed, in the `pom.xml` files: the factory builds and tests up to 15 of them with your change. One with `-legacy` in its name can hold the classes of the module you changed: build it too.

To run one file of JavaScript tests, build its module once with `-DskipTests`. Then go to the folder of its package, the nearest `package.json` above it, and run `PATH="<module>/target/node:$PATH" TZ=UTC node_modules/.bin/vitest run <file> --reporter=default`: without this reporter, some packages print no result.
