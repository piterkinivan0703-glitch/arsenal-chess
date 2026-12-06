export default [
  {
    test: {
      name: "packages",
      include: [
        "packages/{app,bot,catalog,cosmetics,rating,rules-engine}/src/**/*.test.{ts,tsx}",
      ],
      environment: "node",
    },
  },
  "packages/worker",
];
