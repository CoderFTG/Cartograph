import { SignIn } from "@clerk/nextjs";
import { Suspense } from "react";
import { ThemeToggle } from "@/components/theme-toggle";

export default function SignInPage() {
  return (
    <div className="min-h-dvh flex flex-col bg-bg text-text">
      <header className="h-11 border-b border-border bg-surface px-4 flex items-center justify-between">
        <span className="font-mono text-xs font-semibold tracking-tight">
          Cartograph
        </span>
        <ThemeToggle />
      </header>
      <main className="flex-1 flex items-center justify-center p-6">
        <Suspense>
          <SignIn />
        </Suspense>
      </main>
    </div>
  );
}
