"use client";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="fr">
      <body
        style={{
          fontFamily: "system-ui, sans-serif",
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
        }}
      >
        <main style={{ maxWidth: 420, padding: 24 }}>
          <h1 style={{ fontSize: 28 }}>Une erreur est survenue</h1>
          <p>L&apos;application n&apos;a pas pu afficher cette page.</p>
          <button type="button" onClick={() => reset()}>
            Réessayer
          </button>
        </main>
      </body>
    </html>
  );
}
