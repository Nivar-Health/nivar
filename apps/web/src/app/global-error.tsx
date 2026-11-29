"use client";

import { useEffect } from "react";
import Link from "next/link";
import { captureClientError } from "@/lib/analytics";
import { SITE } from "@/lib/site-facts";

/**
 * Root App Router fatal error boundary.
 * Renders its own <html> and <body> with self-contained inline styling so recovery works
 * even when root stylesheets fail to load.
 */
export default function GlobalErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    captureClientError(error, {
      tags: { boundary: "global_error" },
      extra: error.digest ? { digest: error.digest } : undefined,
    });
  }, [error]);

  return (
    <html lang="en-IN">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#f6faf9",
          color: "#0f2a2a",
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
          padding: "24px",
        }}
      >
        <main
          style={{
            width: "100%",
            maxWidth: "440px",
            backgroundColor: "#ffffff",
            border: "1px solid #d9e6e4",
            borderRadius: "24px",
            padding: "32px 28px",
            textAlign: "center",
            boxShadow: "0 12px 32px -12px rgba(15, 42, 42, 0.12)",
          }}
        >
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              fontWeight: 700,
              fontSize: "18px",
              color: "#0c5c5c",
              letterSpacing: "-0.01em",
            }}
          >
            <span
              aria-hidden
              style={{
                width: "10px",
                height: "10px",
                borderRadius: "9999px",
                backgroundColor: "#0c5c5c",
                display: "inline-block",
              }}
            />
            Nivar Health
          </div>

          <h1 style={{ margin: "20px 0 8px", fontSize: "24px", lineHeight: 1.25, fontWeight: 600 }}>
            We couldn&apos;t load Nivar right now
          </h1>
          <p style={{ margin: 0, fontSize: "14px", lineHeight: 1.6, color: "#4d6766" }}>
            An unexpected error interrupted this page. Your account and clinical records are safe.
          </p>

          {error.digest ? (
            <p style={{ margin: "12px 0 0", fontSize: "12px", fontFamily: "monospace", color: "#6d8584" }}>
              Reference: {error.digest}
            </p>
          ) : null}

          <div
            style={{
              marginTop: "24px",
              display: "flex",
              flexWrap: "wrap",
              gap: "10px",
              justifyContent: "center",
            }}
          >
            <button
              type="button"
              onClick={reset}
              style={{
                flex: "1 1 140px",
                height: "44px",
                borderRadius: "9999px",
                border: "none",
                backgroundColor: "#0c5c5c",
                color: "#ffffff",
                fontSize: "14px",
                fontWeight: 600,
                cursor: "pointer",
                padding: "0 20px",
              }}
            >
              Try again
            </button>
            <Link
              href="/"
              style={{
                flex: "1 1 140px",
                height: "44px",
                borderRadius: "9999px",
                border: "1px solid #c9dbda",
                backgroundColor: "#ffffff",
                color: "#0f2a2a",
                fontSize: "14px",
                fontWeight: 600,
                textDecoration: "none",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "0 20px",
                boxSizing: "border-box",
              }}
            >
              Return home
            </Link>
          </div>

          <p
            style={{
              margin: "24px 0 0",
              paddingTop: "16px",
              borderTop: "1px solid #e6efee",
              fontSize: "12px",
              lineHeight: 1.5,
              color: "#5b7473",
            }}
          >
            {SITE.emergency.full}
          </p>
        </main>
      </body>
    </html>
  );
}
