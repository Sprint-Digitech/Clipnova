import { getSession } from "@/lib/auth";
import IntroPage from "@/components/landing/IntroPage";

// Opening the site (or signing in) shows the introduction first; its button
// leads to Home (dashboard) when signed in, otherwise to sign in.
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const session = await getSession();

  return (
    <IntroPage
      user={
        session
          ? { name: session.name || session.email.split("@")[0], isAdmin: session.role === "ADMIN" }
          : null
      }
    />
  );
}
