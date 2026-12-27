// What a changed file is, from its path: the one place that knows where the tests of a repository are.

/** A test made with Node.js, which is beside the code of its package, under src/main/. */
export const isScriptTest = (path) => /(^|\/)__tests__\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
/** A test, or a file that only tests use. Those of the functional tests that are in src/main/ are isFunctional(). */
export const isTest = (path) => /(^|\/)src\/test\//.test(path) || isScriptTest(path);
/** Is this file part of the functional tests? Their page objects are main code, and only these tests use them. */
export const isFunctional = (path) => /(^|\/)[\w.-]+-test(s|-docker|-pageobjects)?\//.test(path);
export const isPom = (path) => /(^|\/)pom\.xml$/.test(path);
/** Neither a test nor what only tests use: it changes what is released, or how it is built. */
export const isReleased = (path) => !isTest(path) && !isFunctional(path);
/** What users see: wiki pages, templates and skin files. */
export const isUi = (path) => /(^|\/)src\/main\/(resources|webapp|webjar)\/.*\.(xml|vm|js|css|less|html)$/.test(path)
  && !/(^|\/)META-INF\//.test(path);
