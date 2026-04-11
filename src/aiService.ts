const ZHIPU_API_KEY = import.meta.env.VITE_ZHIPU_API_KEY;

const validateApiKey = () => {
  if (!ZHIPU_API_KEY || ZHIPU_API_KEY.includes('你的_ZHIPU_API_KEY_粘贴在这里')) {
    throw new Error("请先在 .env.local 中配置真实的 VITE_ZHIPU_API_KEY");
  }
};

export async function generateExampleSentence(word: string): Promise<string> {
  validateApiKey();

  const response = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${ZHIPU_API_KEY}`
    },
    body: JSON.stringify({
      model: 'glm-4-flash',
      messages: [
        {
          role: 'user',
          content: `请用英文单词 "${word}" 造一个适合中国小学生难度理解的英文例句，只返回英文句子即可，不要有任何废话。`
        }
      ],
      temperature: 0.7,
      max_tokens: 100
    })
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error?.message || '调用智谱 AI API 失败');
  }

  const data = await response.json();
  // 获取生成的文本并去除可能的多余空格或引号
  const generatedText = data.choices[0]?.message?.content?.trim() || "";
  return generatedText.replace(/^["']|["']$/g, ''); 
}

export interface WordDetails {
  pos: string;
  meaning: string;
  example: string;
}

export async function generateWordDetails(word: string): Promise<WordDetails> {
  validateApiKey();

  const response = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${ZHIPU_API_KEY}`
    },
    body: JSON.stringify({
      model: 'glm-4-flash',
      messages: [
        {
          role: 'user',
          content: `请提供英文单词 "${word}" 的词性、中文释义，以及一个适合中国小学生难度理解的英文例句。
请必须严格以合法的 JSON 格式返回，不要有任何多余的 Markdown 标记或废话。格式如下：
{
  "pos": "n.",
  "meaning": "苹果",
  "example": "I eat an apple."
}`
        }
      ],
      response_format: { type: "json_object" },
      temperature: 0.7,
      max_tokens: 500
    })
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error?.message || '调用智谱 AI API 失败');
  }

  const data = await response.json();
  const aiResponseText = data.choices[0]?.message?.content?.trim() || "";
  
  // 1. 增强 JSON 解析容错：清除 Markdown 标记
  let cleanJsonStr = aiResponseText.replace(/```json|```/g, '').trim();
  
  // 2. 暴力的字符串截取：提取最外层的 {}
  const startIndex = cleanJsonStr.indexOf('{');
  const endIndex = cleanJsonStr.lastIndexOf('}');
  if (startIndex !== -1 && endIndex !== -1) {
    cleanJsonStr = cleanJsonStr.substring(startIndex, endIndex + 1);
  }
  
  try {
    return JSON.parse(cleanJsonStr) as WordDetails;
  } catch (error) {
    console.warn("初次 JSON 解析失败，尝试智能重试...");
    try {
      const fallbackStr = cleanJsonStr.replace(/\}\s*\}+$/, '}');
      return JSON.parse(fallbackStr) as WordDetails;
    } catch (fallbackError) {
      console.error("JSON解析失败的数据:", aiResponseText);
      throw new Error("AI 返回数据格式错误，请重试");
    }
  }
}

export interface GeneratedWordData {
  word: string;
  translation: string;
  example_en: string;
  example_zh: string;
}

export interface GeneratedGroupData {
  words: GeneratedWordData[];
  story_en: string;
  story_zh: string;
}

export async function generateWorkshopContent(words: string[]): Promise<GeneratedGroupData> {
  validateApiKey();

  const prompt = `你是一个小学英语教育专家。我有一组英语单词：[${words.join(', ')}]。请为每个单词造一个极简、符合中国小学生认知水平的英文例句。同时，请用这组单词编写一个简短有趣的英文小故事。
请必须严格以合法的 JSON 格式返回，不要有任何多余的 Markdown 标记或废话。格式如下：
{
  "words": [
    {"word": "apple", "translation": "n. 苹果", "example_en": "I eat an apple.", "example_zh": "我吃一个苹果。"}
  ],
  "story_en": "This is a story about an apple...",
  "story_zh": "这是一个关于苹果的故事..."
}`;

  const response = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${ZHIPU_API_KEY}`
    },
    body: JSON.stringify({
      model: 'glm-4-flash',
      messages: [
        {
          role: 'user',
          content: prompt
        }
      ],
      response_format: { type: "json_object" },
      temperature: 0.7,
      max_tokens: 2000
    })
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error?.message || '调用智谱 AI API 生成教案失败');
  }

  const data = await response.json();
  const aiResponseText = data.choices[0]?.message?.content?.trim() || "";
  
  // 1. 增强 JSON 解析容错：清除 Markdown 标记
  let cleanJsonStr = aiResponseText.replace(/```json|```/g, '').trim();
  
  // 2. 暴力的字符串截取：提取最外层的 {}
  const startIndex = cleanJsonStr.indexOf('{');
  const endIndex = cleanJsonStr.lastIndexOf('}');
  if (startIndex !== -1 && endIndex !== -1) {
    cleanJsonStr = cleanJsonStr.substring(startIndex, endIndex + 1);
  }
  
  try {
    return JSON.parse(cleanJsonStr) as GeneratedGroupData;
  } catch (error) {
    // 3. 智能重试机制 (Fallback Parse)：如果还是失败，尝试修复结尾多余的 }
    console.warn("初次 JSON 解析失败，尝试智能重试...");
    try {
      // 替换末尾可能出现的多余 }（比如把 } } 或 }} 替换成单个 }）
      const fallbackStr = cleanJsonStr.replace(/\}\s*\}+$/, '}');
      return JSON.parse(fallbackStr) as GeneratedGroupData;
    } catch (fallbackError) {
      console.error("JSON解析失败的数据:", aiResponseText);
      throw new Error("AI 返回数据格式错误，请重试");
    }
  }
}

export async function cleanOcrText(ocrText: string): Promise<string> {
  validateApiKey();

  const response = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${ZHIPU_API_KEY}`
    },
    body: JSON.stringify({
      model: 'glm-4-flash',
      messages: [
        {
          role: 'user',
          content: `这是一段经过 OCR 识别的原始文本，可能存在乱序和典型的视觉识别错误（例如把 rn 识别为 m，1 识别为 l，c 识别为 e 等）。
你的任务是：
1. 提取出所有的有效英文单词。
2. 根据英文拼写规则和词汇表，自动纠正那些因 OCR 导致的明显拼写错误。
3. 过滤掉无意义的乱码和非英文字符。
4. 最终仅返回正确的英文单词，以逗号分隔，绝对不要包含任何其他说明性文字。

OCR 文本：
${ocrText}`
        }
      ],
      temperature: 0.3,
      max_tokens: 1000
    })
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error?.message || '调用智谱 AI API 清洗 OCR 数据失败');
  }

  const data = await response.json();
  const generatedText = data.choices[0]?.message?.content?.trim() || "";
  return generatedText.replace(/^["']|["']$/g, ''); 
}
