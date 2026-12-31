import type { NextConfig } from "next";

const certificateAssets = [
  "./assets/certificates/company-logo.png",
  "./assets/certificates/authorized-signature.png",
  "./assets/certificates/fonts/**/*.ttf",
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,

  async redirects() {
    return [
      {
        source: "/internships",
        destination: "/#internships",
        permanent: true,
      },
    ];
  },

  typescript: {
    ignoreBuildErrors: false,
  },

  outputFileTracingIncludes: {
    "/api/admin/certificates": certificateAssets,
    "/api/admin/certificates/preview": certificateAssets,
    "/api/student-admin/certificates": certificateAssets,
    "/api/student-admin/certificates/preview": certificateAssets,
  },
};

export default nextConfig;
