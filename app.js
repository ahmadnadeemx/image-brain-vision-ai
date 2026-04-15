require("dotenv").config();

const express = require("express");
const multer = require("multer");

const app = express();
const port = process.env.PORT || 3000;
const model =
  process.env.GROQ_MODEL || "meta-llama/llama-4-scout-17b-16e-instruct";
const allowedMimeTypes = ["image/jpeg", "image/png"];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    // Groq's base64 image input limit is lower than the raw file size.
    fileSize: 3 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (allowedMimeTypes.includes(file.mimetype)) {
      cb(null, true);
      return;
    }

    cb(new Error("Please upload a JPG or PNG image under 3 MB."));
  },
});

app.set("view engine", "ejs");
app.set("views", `${__dirname}/views`);
app.use(express.static("public"));
app.use(express.urlencoded({ extended: true }));

app.get("/", (_req, res) => {
  res.render("index", {
    result: null,
    error: null,
    imageDataUrl: null,
  });
});

app.post("/analyze", upload.single("image"), async (req, res) => {
  try {
    if (!process.env.GROQ_API_KEY) {
      throw new Error("Missing GROQ_API_KEY. Add your Groq API key in the .env file.");
    }

    if (!req.file) {
      throw new Error("Please choose an image before clicking Generate.");
    }

    const imageDataUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString("base64")}`;
    const result = await generateImageMetadata(imageDataUrl);

    res.render("index", {
      result,
      error: null,
      imageDataUrl,
    });
  } catch (error) {
    res.status(400).render("index", {
      result: null,
      error: error.message || "Something went wrong while analyzing the image.",
      imageDataUrl: null,
    });
  }
});

async function generateImageMetadata(imageDataUrl) {
  const prompt = [
    "Analyze this image and return valid JSON only.",
    'Use this exact schema: {"title":"short title","description":"2 to 3 clear sentences"}',
    "The title should be short and natural.",
    "The description should be easy to understand and describe the visible image only.",
    "Do not add markdown or extra text.",
  ].join(" ");

  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: imageDataUrl } },
          ],
        },
      ],
      max_tokens: 250,
      temperature: 0.2,
    }),
  });

  const data = await response.json();

  if (!response.ok) {
    const message = data.error?.message || data.error || "Groq request failed.";
    throw new Error(message);
  }

  const rawContent = data.choices?.[0]?.message?.content;

  if (!rawContent) {
    throw new Error("The AI did not return any text.");
  }

  const parsed = extractJsonObject(rawContent);

  return {
    title: parsed.title || "Untitled image",
    description: parsed.description || rawContent,
    raw: rawContent,
  };
}

function extractJsonObject(text) {
  try {
    return JSON.parse(text);
  } catch (_error) {
    const match = text.match(/\{[\s\S]*\}/);

    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch (_nestedError) {
        return {
          title: "Generated image title",
          description: text,
        };
      }
    }

    return {
      title: "Generated image title",
      description: text,
    };
  }
}

app.use((error, _req, res, _next) => {
  res.status(400).render("index", {
    result: null,
    error: error.message || "Unexpected server error.",
    imageDataUrl: null,
  });
});

if (require.main === module) {
  app.listen(port, () => {
    console.log(`Server is running at http://localhost:${port}`);
  });
}

module.exports = app;



