import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface AppCardProps {
  href: string;
  title: string;
  description: string;
  tags: string[];
  privacyNote?: string;
}

export function AppCard({ href, title, description, tags, privacyNote }: AppCardProps) {
  return (
    <Card className="lift flex flex-col bg-muted/60 shadow-sm">
      <CardHeader className="p-8 pb-4">
        <CardTitle className="text-2xl">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4 px-8">
        <ul className="flex flex-wrap gap-2" aria-label="Technologies and topics">
          {tags.map((t) => (
            <li key={t}>
              <Badge>{t}</Badge>
            </li>
          ))}
        </ul>
        {privacyNote ? <p className="text-sm text-muted-foreground">{privacyNote}</p> : null}
      </CardContent>
      <CardFooter className="px-8 pb-8">
        <Link href={href} className={cn(buttonVariants({ size: "default" }))}>
          Open {title}
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      </CardFooter>
    </Card>
  );
}
