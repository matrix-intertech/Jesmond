import Link from "next/link";

const CATEGORIES = [
 {
 title: "Popular Universities",
 items: [
 { label: "Monash University", href: "/search?university=monash" },
 { label: "University of Melbourne", href: "/search?university=unimelb" },
 { label: "UNSW Sydney", href: "/search?university=unsw" },
 { label: "RMIT", href: "/search?university=rmit" },
 ]
 },
 {
 title: "Room Types",
 items: [
 { label: "Private Studio", href: "/search?roomType=studio" },
 { label: "En-suite Room", href: "/search?roomType=ensuite" },
 { label: "Shared Room", href: "/search?roomType=shared" },
 { label: "Entire Apartment", href: "/search?roomType=apartment" },
 ]
 },
 {
 title: "Budget & Move-in",
 items: [
 { label: "Under $300/wk", href: "/search?maxPrice=300" },
 { label: "Premium ($500+)", href: "/search?minPrice=500" },
 { label: "Semester 1 (Feb)", href: "/search?moveIn=sem1" },
 { label: "Available Now", href: "/search?moveIn=immediate" },
 ]
 }
];

export function QuickDiscoveryStrip({
  universitiesEnabled = false,
}: {
  universitiesEnabled?: boolean;
} = {}) {
 const visibleCategories = universitiesEnabled
   ? CATEGORIES
   : CATEGORIES.filter((category) => category.title !== "Popular Universities");

 return (
 <section className="w-full max-w-[1440px] mx-auto px-6 sm:px-12 lg:px-16 py-16 border-t border-border-strong/60 relative z-10 bg-surface-muted">

 <div className="flex flex-col md:flex-row gap-12 lg:gap-24">
 {visibleCategories.map((category, idx) => (
 <div
 key={category.title}
 style={{ animationDelay: `${idx * 100}ms` }}
 className="flex-1 animate-section-reveal-up"
 >
 <h3 className="text-[11px] font-bold text-text-muted uppercase tracking-widest mb-6">
 {category.title}
 </h3>

 <div className="flex flex-wrap gap-3">
 {category.items.map((item) => (
 <Link
 key={item.label}
 href={item.href}
 className="group relative px-5 py-2.5 bg-surface border border-border-strong rounded-full text-[13px] font-medium text-text-secondary hover:text-primary hover:border-border-strong transition-all duration-300 shadow-[0_2px_10px_-4px_rgba(0,0,0,0.02)] hover:shadow-[0_4px_12px_-4px_rgba(0,0,0,0.08)]"
 >
 <span className="relative z-10">{item.label}</span>
 {/* Subtle hover gradient background */}
 <div className="absolute inset-0 bg-surface-muted/50 rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
 </Link>
 ))}
 </div>
 </div>
 ))}
 </div>

 </section>
 );
}
