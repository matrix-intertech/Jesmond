import { BuyerPortalGuard } from "@/components/buyer/BuyerPortalGuard";

export default function BuyerPortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <BuyerPortalGuard>{children}</BuyerPortalGuard>;
}
