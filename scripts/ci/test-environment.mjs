// Explicit allowlist keeps production DB, OAuth and one-time imports out of test workers.
export function testEnvironment(source){
 const allowed=/^(PATH|HOME|USER|TMPDIR|TMP|TEMP|SystemRoot|COMSPEC|PATHEXT|LANG|LC_ALL|TZ|FORCE_COLOR|NO_COLOR)$/i;
 return Object.fromEntries(Object.entries(source).filter(([key])=>allowed.test(key)));
}
