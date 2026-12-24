import { siteUrl } from "../site-url";

const image = siteUrl("/social-card.png");

const imageAlt =
  "Effect × AT Protocol. TypeScript SDK for clients and servers. A stack of records connects to an app and code.";

export function PageMetadata({
  path,
  title,
  description,
}: {
  path: string;
  title: string;
  description: string;
}) {
  const canonical = siteUrl(path);

  return (
    <>
      <title>{title}</title>
      <meta name="description" content={description} />
      <link rel="canonical" href={canonical} />
      <link rel="describedby" href={siteUrl("/llms.txt")} />
      {path !== "/" && (
        <link rel="alternate" type="text/markdown" href={canonical + ".md"} />
      )}
      <meta property="og:site_name" content="Effect × AT Protocol" />
      <meta property="og:type" content={path === "/" ? "website" : "article"} />
      <meta property="og:url" content={canonical} />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:image" content={image} />
      <meta property="og:image:type" content="image/png" />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta property="og:image:alt" content={imageAlt} />
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={image} />
      <meta name="twitter:image:alt" content={imageAlt} />
    </>
  );
}
