"use client";

export default function AppError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 py-16">
      <h1 className="font-display text-3xl text-primary">Une erreur est survenue</h1>
      <p className="text-sm text-muted-foreground">
        L&apos;action n&apos;a pas abouti. Réessayez dans un instant.
      </p>
      <button
        type="button"
        className="w-fit rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground"
        onClick={() => reset()}
      >
        Réessayer
      </button>
    </main>
  );
}
