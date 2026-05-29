module.exports = {
  apps: [
    {
      name: "find-email-codes",
      script: "index.js",
      cwd: "G:/Proyectos/RKS/find-email-codes",
      instances: 1,
      autorestart: true,
      watch: false,
      env: {
        NODE_ENV: "production",
        PORT: 3004,
      },
    },
  ],
};