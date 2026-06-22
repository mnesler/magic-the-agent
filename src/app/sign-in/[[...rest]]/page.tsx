import { SignIn } from "@clerk/nextjs";

export default function SignInPage() {
  return (
    <main className="landing">
      <SignIn />
    </main>
  );
}