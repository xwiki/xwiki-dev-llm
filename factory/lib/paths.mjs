// What a changed file is, from its path: the one place that knows where the tests of a repository are.

/** A test made with Node.js, which is beside the code of its package, under src/main/. */
export const isScriptTest = (path) => /(^|\/)__tests__\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
/** A test, or a file that only tests use. Those of the functional tests that are in src/main/ are isFunctional(). */
export const isTest = (path) => /(^|\/)src\/test\//.test(path) || isScriptTest(path);
/** The modules named as functional tests that are something else: the tools for tests, which are released. */
const NOT_FUNCTIONAL = new RegExp("(^|/)(xwiki-(commons-tool|commons-filter|rendering|platform)-test"
  + "|xwiki-rendering-integration-tests)/");
/** The page objects that the functional tests of all modules share: built with these, and with all checks. */
const SHARED_PAGES = /(^|\/)xwiki-platform-test-ui\/src\/main\/.*\/po\//;
/** Is this file part of the functional tests? Their page objects are main code, and only these tests use them. */
export const isFunctional = (path) => SHARED_PAGES.test(path)
  || (/(^|\/)[\w.-]+-test(s|-docker|-pageobjects)?\//.test(path) && !NOT_FUNCTIONAL.test(path));
export const isPom = (path) => /(^|\/)pom\.xml$/.test(path);
/** Neither a test nor what only tests use: it changes what is released, or how it is built. */
export const isReleased = (path) => !isTest(path) && !isFunctional(path);
/** What users see: wiki pages, templates, skin files and what runs in the browser. */
const UI = /(^|\/)src\/main\/(resources|webapp|webjar|node)\/.*\.(xml|vm|html|css|less|scss|vue|[cm]?[jt]sx?)$/;
/** How the packages are built, and the types of others. */
const NOT_UI = /(^|\/)META-INF\/|\.config\.\w+$|\.d\.[cm]?ts$/;
export const isUi = (path) => UI.test(path) && !isScriptTest(path) && !NOT_UI.test(path);
