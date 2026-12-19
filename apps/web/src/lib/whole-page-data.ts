// Milestone 31: in-app page changes on the production build sometimes never finished. The page
// data arrived quickly, but when it came in many small pieces the page didn't change (the Milestone
// 30 day sheet hung 5 times in 6). Reading the data in full before Next.js sees it fixed every
// case, so this script, run before the app starts, does that for page data and form replies
// (both are sent as "text/x-component"). Everything else passes through untouched.
//
// It keeps the reply's address and redirect flag, which Next.js reads after a redirect.
// Remove it once a Next.js upgrade passes the navigation check in docs/m31-review.md without it.
export const wholePageDataScript = `(function () {
  var original = window.fetch;
  if (!original || !window.Response) return;
  window.fetch = function () {
    return original.apply(this, arguments).then(function (res) {
      var type = res.headers.get("content-type") || "";
      if (type.indexOf("text/x-component") !== 0 || !res.body || res.status < 200 || res.status === 204) return res;
      return res.arrayBuffer().then(function (data) {
        var whole = new Response(data, { status: res.status, statusText: res.statusText, headers: res.headers });
        try {
          Object.defineProperty(whole, "url", { value: res.url });
          Object.defineProperty(whole, "redirected", { value: res.redirected });
        } catch (e) {}
        return whole;
      });
    });
  };
})();`;
