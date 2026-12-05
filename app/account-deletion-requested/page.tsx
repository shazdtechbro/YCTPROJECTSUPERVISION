import Link from "next/link";

export default function DeletionRequested() {
  return <main className="mx-auto max-w-lg space-y-4 p-6">
    <h1 className="text-2xl font-bold">Account deletion requested</h1>
    <p>Your account is disabled. Your department will review the request and any academic records it needs to keep.</p>
    <Link href="/" className="font-medium text-primary underline">Back to home</Link>
  </main>;
}
