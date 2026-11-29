import { useEffect, useState, type ReactNode } from "react";

import { electronBrowserBridge } from "@/browser/electronBridge";
import { faviconURLForPage } from "@/browser/helpers";

type BrowserFaviconProps = {
  className?: string;
  fallback: ReactNode;
  faviconURL?: string;
  loading?: boolean;
  pageURL: string;
};

const pageFaviconLimit = 128;
const pageFavicons = new Map<string, string>();

export function BrowserFavicon(props: BrowserFaviconProps) {
  const pageURL = faviconPageURL(props.pageURL);
  return <PageFavicon key={pageURL || props.pageURL} {...props} pageURL={pageURL} />;
}

function PageFavicon({ className, fallback, faviconURL, loading, pageURL }: BrowserFaviconProps) {
  const [cachedURL, setCachedURL] = useState(() => pageFavicons.get(pageURL) || "");
  const [decodedURL, setDecodedURL] = useState("");
  const [resolved, setResolved] = useState<{ request: string; source: string }>();
  const conventionalURL = faviconURLForPage(pageURL);
  const requestedURL = faviconURL?.trim() || conventionalURL;
  // A return visit already has the page's icon. Wait for a real replacement
  // instead of trying the conventional path again.
  const request = cachedURL && requestedURL === conventionalURL ? "" : requestedURL;
  const candidate = resolved?.request === request ? resolved.source : request;
  const visibleURL = loading ? cachedURL : decodedURL || cachedURL;

  useEffect(() => {
    const resolveFavicon = electronBrowserBridge()?.resolveFavicon;
    if (!resolveFavicon || !request || request.startsWith("data:") || !pageURL) {
      return;
    }
    let disposed = false;
    void resolveFavicon({ url: request, pageURL })
      .then((resolvedURL) => {
        if (!disposed && resolvedURL.startsWith("data:image/")) {
          setResolved({ request, source: resolvedURL });
        }
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, [request, pageURL]);

  useEffect(() => {
    if (loading || !pageURL || !decodedURL) return;
    pageFavicons.delete(pageURL);
    pageFavicons.set(pageURL, decodedURL);
    if (pageFavicons.size > pageFaviconLimit) {
      pageFavicons.delete(pageFavicons.keys().next().value!);
    }
    setCachedURL(decodedURL);
  }, [decodedURL, loading, pageURL]);

  const sources = candidate && candidate !== visibleURL ? [visibleURL, candidate] : [visibleURL];
  return (
    <>
      {!loading && !visibleURL ? fallback : null}
      {sources.filter(Boolean).map(source => (
        <img
          key={source}
          alt=""
          className={className}
          draggable={false}
          hidden={source !== visibleURL}
          src={source}
          onLoad={() => { if (source === candidate) setDecodedURL(source); }}
          onError={() => {
            if (source === decodedURL) setDecodedURL("");
            if (source === cachedURL) {
              if (pageFavicons.get(pageURL) === source) pageFavicons.delete(pageURL);
              setCachedURL("");
            }
          }}
        />
      ))}
    </>
  );
}

function faviconPageURL(pageURL: string): string {
  try {
    const page = new URL(pageURL);
    if (
      (page.protocol === "http:" || page.protocol === "https:") &&
      !page.username &&
      !page.password
    ) {
      page.hash = "";
      return page.href;
    }
  } catch {
    /* Non-page URLs have no site icon. */
  }
  return "";
}
