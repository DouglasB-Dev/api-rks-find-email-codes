const path = require("path");

require("dotenv").config({ path: path.join(__dirname, ".env") });

const express = require("express");
const registerFindEmailCodesRoute = require("./route");

const app = express();
const port = Number(process.env.PORT) || 3004;

app.disable("x-powered-by");
app.use(express.json());

registerFindEmailCodesRoute(app);

app.listen(port, () => {
  console.log(`find-email-codes listening on port ${port}`);
});