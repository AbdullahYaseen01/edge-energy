import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4", {
  variants: {
    variant: {
      default: "border-transparent bg-secondary text-secondary-foreground",
      producing: "border-producing/30 bg-producing/15 text-producing",
      permitted: "border-permitted/30 bg-permitted/15 text-permitted",
      royalty: "border-royalty/30 bg-royalty/15 text-royalty",
      positive: "border-positive/30 bg-positive/15 text-positive",
      risk: "border-risk/30 bg-risk/15 text-risk",
      pending: "border-pending/30 bg-pending/15 text-pending",
      outline: "text-foreground",
    },
  },
  defaultVariants: { variant: "default" },
});

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
