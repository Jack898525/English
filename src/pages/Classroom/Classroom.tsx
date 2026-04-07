import { Presentation, StopCircle, ArrowLeft, X, Check, Plus, Wand2, Ghost, ChevronDown, RefreshCw, UploadCloud, PlayCircle, CheckCircle2, Image as ImageIcon, Loader2 } from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import clsx from "clsx";
import { generateExampleSentence, cleanOcrText } from "../../aiService";
import { useStore } from "../../store/useStore";
import { checkWordHistory, saveMistakes, updateWordStatus } from "../../supabaseClient";
import Tesseract, { PSM } from "tesseract.js";

interface Flashcard {
  id: number;
  word: string;
  pos: string;
  meaning: string;
  example: string;
}

const MOCK_END_STORY = "Once upon a time, a young student decided to make a thorough review of all the new words. Although feeling a bit embarrassed at first, he quickly got the hang of it. He even remembered to keep the receipt of his hard work!";

// 打字机组件
const TypewriterText = ({ text }: { text: string }) => {
  const [displayedText, setDisplayedText] = useState("");
  
  useEffect(() => {
    let index = 0;
    const interval = setInterval(() => {
      setDisplayedText((prev) => prev + text.charAt(index));
      index++;
      if (index >= text.length) clearInterval(interval);
    }, 30);
    return () => clearInterval(interval);
  }, [text]);

  return <p className="text-lg leading-loose font-serif text-slate-700">{displayedText}</p>;
};

export default function Classroom() {
  const navigate = useNavigate();
  const { currentStudent, classDate } = useStore();

  const [isClassStarted, setIsClassStarted] = useState(false);
  const [wordList, setWordList] = useState<Flashcard[]>([]);
  const [importText, setImportText] = useState("");

  const [showEndModal, setShowEndModal] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [showMeaning, setShowMeaning] = useState(false);
  const [showExample, setShowExample] = useState(false);
  const [isLoadingExample, setIsLoadingExample] = useState(false);
  const [exitDirection, setExitDirection] = useState<"left" | "right">("right");
  const [showStoryModal, setShowStoryModal] = useState(false);
  const [reviewResults, setReviewResults] = useState<Record<number, "known" | "unknown">>({});
  const [expandedSummaryCardId, setExpandedSummaryCardId] = useState<number | null>(null);
  
  const [dynamicExamples, setDynamicExamples] = useState<Record<number, string>>({});
  const [isGenerating, setIsGenerating] = useState(false);
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Toast 查重相关
  const [toastItem, setToastItem] = useState<{ id: number, word: string } | null>(null);
  const [checkedWordsCache, setCheckedWordsCache] = useState<Set<string>>(new Set());

  // 未掌握单词记录数组
  const [unlearnedWords, setUnlearnedWords] = useState<string[]>([]);

  // 如果没有选中学生，默认回退或者处理
  useEffect(() => {
    if (!currentStudent) {
      navigate('/dashboard');
    }
  }, [currentStudent, navigate]);

  // 监听输入文本查重
  useEffect(() => {
    if (!importText.trim() || isClassStarted) return;

    const timer = setTimeout(async () => {
      const currentWords = importText.match(/[a-zA-Z]+/g) || [];
      const uniqueWords = Array.from(new Set(currentWords.map(w => w.toLowerCase())));
      
      for (const w of uniqueWords) {
        if (checkedWordsCache.has(w)) continue;
        
        setCheckedWordsCache(prev => new Set(prev).add(w));
        
        try {
          const res = await checkWordHistory(currentStudent?.id, w);
          if (res && (res.status === 'learned' || res.status === 'learned_global')) {
            setToastItem({ id: Date.now(), word: w });
            
            // 自动过滤：从 importText 中剔除该单词
            setImportText(prev => {
              const regex = new RegExp(`\\b${w}\\b`, 'gi');
              return prev.replace(regex, '').replace(/[\n,]+/g, '\n').trim();
            });

            setTimeout(() => {
              setToastItem(current => current?.word === w ? null : current);
            }, 5000);
          }
        } catch (err) {
          console.error("查重出错:", err);
        }
      }
    }, 800);

    return () => clearTimeout(timer);
  }, [importText, checkedWordsCache, currentStudent, isClassStarted]);

  // 手动恢复被过滤的词
  const handleRestoreWord = (wordStr: string) => {
    setImportText(prev => prev ? `${prev}\n${wordStr}` : wordStr);
    setToastItem(null);
  };

  const currentCard = wordList[currentIndex];
  // 优先使用 AI 生成的新例句，否则使用默认例句
  const displayExample = currentCard ? (dynamicExamples[currentCard.id] || currentCard.example) : "";

  const handleStartClass = async () => {
    if (!importText.trim()) return;

    // 简单模拟分词解析
    const parsedWords = importText
      .split(/[\n,]+/)
      .map(w => w.trim())
      .filter(w => w.length > 0)
      .map((w, i) => ({
        id: Date.now() + i,
        word: w,
        pos: "n/v/adj.",
        meaning: "点击查看释义 (暂无)",
        example: "Click the ghost button to generate an example with AI."
      }));

    if (parsedWords.length > 0) {
      setWordList(parsedWords);
      setIsClassStarted(true);
      setCurrentIndex(0);
      setReviewResults({});
      setDynamicExamples({});
      
      // 在课堂导入时，立刻将单词全量同步到该学生的数据库记录中
      if (currentStudent) {
        const dateToSave = classDate || new Date().toISOString().split('T')[0];
        const wordStrings = parsedWords.map(w => w.word);
        saveMistakes(currentStudent.id, wordStrings, dateToSave).catch(err => {
          console.error("同步全量单词到数据库失败:", err);
        });
      }
    }
  };

  const handleImageUpload = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      alert('请上传图片文件');
      return;
    }

    setIsProcessingImage(true);
    try {
      // 1. Canvas 图像预处理
      const processedImage = await preprocessImage(file);

      // 2. Tesseract OCR 识别，使用 SPARSE_TEXT 模式
      const worker = await Tesseract.createWorker('eng');
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SPARSE_TEXT,
      });
      
      const { data: { text: workerText } } = await worker.recognize(processedImage);
      await worker.terminate();

      if (!workerText.trim()) {
        alert('未能从图片中识别出文字');
        return;
      }

      // 3. AI 清洗提取单词
      const cleanWords = await cleanOcrText(workerText);
      setImportText(prev => prev ? `${prev}\n${cleanWords}` : cleanWords);

    } catch (err) {
      console.error("图片处理失败:", err);
      alert("图片处理失败: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIsProcessingImage(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  // Canvas 图像预处理函数
  const preprocessImage = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error("无法获取 Canvas 上下文"));
          return;
        }

        // 放大 1.5 倍
        const scale = 1.5;
        canvas.width = img.width * scale;
        canvas.height = img.height * scale;

        // 绘制放大后的图片
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        // 获取像素数据进行灰度化和二值化增强
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = imageData.data;

        for (let i = 0; i < data.length; i += 4) {
          // 灰度化：0.299*R + 0.587*G + 0.114*B
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const gray = 0.299 * r + 0.587 * g + 0.114 * b;

          // 增加对比度 / 简单二值化 (阈值可调，这里设为 128)
          const threshold = 128;
          const newValue = gray < threshold ? 0 : 255;

          data[i] = newValue;     // R
          data[i + 1] = newValue; // G
          data[i + 2] = newValue; // B
          // Alpha 通道保持不变 (data[i+3])
        }

        ctx.putImageData(imageData, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error("图片加载失败"));
      img.src = URL.createObjectURL(file);
    });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      if (file.type.startsWith('image/')) {
        handleImageUpload(file);
      }
    }
  };

  const handleShowExample = () => {
    if (showExample) return;
    setIsLoadingExample(true);
    setTimeout(() => {
      setIsLoadingExample(false);
      setShowExample(true);
    }, 1000);
  };

  const handleNextCard = async (direction: "left" | "right") => {
    // 记录复习结果
    if (currentCard) {
      const isKnown = direction === "right";
      
      setReviewResults(prev => ({
        ...prev,
        [currentCard.id]: isKnown ? "known" : "unknown"
      }));
      
      // 实时更新数据库中的掌握状态
      if (currentStudent) {
        const dateToSave = classDate || new Date().toISOString().split('T')[0];
        // 我们不 await，让它在后台异步执行，不阻塞 UI 翻卡片动画
        updateWordStatus(currentStudent.id, currentCard.word, isKnown, dateToSave).catch(err => {
          console.error("更新单词状态失败:", err);
        });
      }
      
      // 如果点击了不会，加入到未掌握列表（供课堂总结展示用，因为状态已实时保存）
      if (!isKnown) {
        setUnlearnedWords(prev => Array.from(new Set([...prev, currentCard.word])));
      }
    }

    setExitDirection(direction);
    // 等待退出动画完成
    setTimeout(() => {
      setCurrentIndex((prev) => prev + 1);
      setShowMeaning(false);
      setShowExample(false);
    }, 300);
  };

  const handleEndClass = () => {
    if (!currentStudent) return;
    
    // 由于我们在 handleNextCard 中已经实时通过 updateWordStatus 更新了所有状态
    // 这里就不需要再批量全量 upsert unlearnedWords 了，直接跳转即可
    alert(`本节课 ${wordList.length} 个生词记录已更新，其中 ${unlearnedWords.length} 个需重点复习。`);
    navigate('/student-space');
  };

  const handleChangeSentence = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isGenerating || !currentCard) return;
    setIsGenerating(true);
    try {
      const newSentence = await generateExampleSentence(currentCard.word);
      setDynamicExamples(prev => ({
        ...prev,
        [currentCard.id]: newSentence
      }));
      // 强制展开例句显示
      setShowExample(true);
    } catch (error) {
      console.error("AI 生成失败", error);
      alert("生成失败: " + (error instanceof Error ? error.message : String(error)));
    } finally {
      setIsGenerating(false);
    }
  };

  const todayDate = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });

  if (!currentStudent) return null;

  return (
    <div className="h-full flex flex-col -m-8 bg-slate-900 text-slate-100 overflow-hidden relative">
      {/* 顶栏 */}
      <header className="flex items-center justify-between px-8 py-4 bg-slate-800/50 backdrop-blur-md border-b border-slate-700 shrink-0 z-10">
        <div className="flex items-center gap-4">
          <div 
            className="w-10 h-10 rounded-full flex items-center justify-center text-white font-bold text-lg shadow-sm"
            style={{ backgroundColor: currentStudent.color || "#3B82F6" }}
          >
            {currentStudent.avatar}
          </div>
          <div>
            <h2 className="text-lg font-bold text-white leading-tight">{currentStudent.name}</h2>
            <div className="flex items-center gap-3 text-xs font-medium text-slate-400 mt-0.5">
              <span>{todayDate}</span>
              <span className="w-1 h-1 rounded-full bg-slate-600"></span>
              <span className="text-blue-300">今日生词: {wordList.length} 个</span>
            </div>
          </div>
        </div>

        {isClassStarted && (
          <button 
            onClick={() => setShowEndModal(true)}
            className="flex items-center gap-2 px-4 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 border border-red-500/20 rounded-lg font-medium transition-colors"
          >
            <StopCircle className="w-5 h-5" />
            结束今日课堂
          </button>
        )}
      </header>

      {/* 舞台区 */}
      <main className="flex-1 flex flex-col items-center justify-center p-8 relative z-0">
        {!isClassStarted ? (
          /* 状态一：课前导入面板 */
          <div className="w-full max-w-2xl bg-slate-800 rounded-3xl shadow-2xl border border-slate-700 p-10 animate-in fade-in zoom-in duration-500">
            <div className="text-center mb-8">
              <div className="w-16 h-16 bg-blue-500/20 rounded-full flex items-center justify-center mx-auto mb-4">
                <Presentation className="w-8 h-8 text-blue-400" />
              </div>
              <h2 className="text-2xl font-bold text-white mb-2">课前导入</h2>
              <p className="text-slate-400">请粘贴今天要讲的单词，每个单词用逗号或换行隔开</p>
            </div>

            <div 
              className="relative border-2 border-dashed rounded-xl p-8 text-center transition-all duration-200 border-slate-600 bg-slate-800 hover:border-slate-500 hover:bg-slate-700/50 min-h-[200px] overflow-hidden"
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
            >
              <textarea 
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                className="absolute inset-0 w-full h-full resize-none bg-transparent text-white p-6 outline-none z-10" 
                placeholder="" 
                disabled={isProcessingImage}
              />

              {/* 隐藏的图片上传 input */}
              <input 
                type="file" 
                accept="image/*"
                ref={fileInputRef}
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    handleImageUpload(e.target.files[0]);
                  }
                }}
              />

              {isProcessingImage ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-800/90 z-20 backdrop-blur-sm">
                  <Loader2 className="w-8 h-8 text-blue-500 animate-spin mb-3" />
                  <p className="text-slate-300 font-medium animate-pulse">正在 AI 智能提取并清洗单词...</p>
                </div>
              ) : !importText && (
                <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center space-y-3 opacity-50 z-0">
                  <div className="flex gap-4">
                    <div className="w-12 h-12 rounded-full bg-slate-700 flex items-center justify-center text-blue-400">
                      <UploadCloud className="w-6 h-6" />
                    </div>
                    <div className="w-12 h-12 rounded-full bg-slate-700 flex items-center justify-center text-purple-400">
                      <ImageIcon className="w-6 h-6" />
                    </div>
                  </div>
                  <p className="text-slate-300 font-medium">将生词粘贴或拖拽图片至此区域</p>
                  <p className="text-sm text-slate-500">支持拖拽 .png, .jpg 自动 OCR 识别</p>
                </div>
              )}
            </div>

            <div className="flex justify-end mt-2">
              <button 
                onClick={() => fileInputRef.current?.click()}
                disabled={isProcessingImage}
                className="text-sm flex items-center gap-1.5 font-medium text-slate-400 hover:text-blue-400 transition-colors"
              >
                <ImageIcon className="w-4 h-4" />
                手动上传图片识别
              </button>
            </div>

            <div className="mt-8 flex justify-center">
              <button 
                onClick={handleStartClass}
                disabled={!importText.trim()}
                className="flex items-center gap-2 px-8 py-3 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:text-slate-500 text-white rounded-xl font-bold transition-all shadow-lg hover:shadow-blue-500/20 disabled:shadow-none hover:-translate-y-0.5"
              >
                <PlayCircle className="w-5 h-5" />
                开始上课
              </button>
            </div>
          </div>
        ) : (
          /* 状态二：正式上课界面 (Flashcard 流) */
          <AnimatePresence mode="wait">
            {currentCard ? (
              <motion.div 
                key={currentCard.id}
              initial={{ opacity: 0, scale: 0.8, x: exitDirection === "left" ? 100 : -100 }}
              animate={{ opacity: 1, scale: 1, x: 0 }}
              exit={{ opacity: 0, scale: 0.8, x: exitDirection === "left" ? -100 : 100 }}
              transition={{ type: "spring", stiffness: 300, damping: 25 }}
              className="w-full max-w-2xl bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col min-h-[400px] relative"
            >
              {/* 换个句子按钮 (悬浮右上角) */}
              <div className="absolute top-6 right-6 z-10">
                <button
                  onClick={handleChangeSentence}
                  disabled={isGenerating}
                  className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-slate-500 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <RefreshCw className={clsx("w-4 h-4", isGenerating && "animate-spin")} />
                  {isGenerating ? "生成中..." : "换个句子"}
                </button>
              </div>

              {/* 卡片主内容区 */}
              <div className="flex-1 p-12 flex flex-col items-center justify-center text-center">
                <h1 className="text-6xl font-bold text-slate-800 tracking-wider mb-6">
                  {currentCard.word}
                </h1>
                
                <div className="w-full max-w-md space-y-6">
                  {/* 查看释义手风琴 */}
                  <div className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-50">
                    <button 
                      onClick={() => setShowMeaning(!showMeaning)}
                      className="w-full flex items-center justify-between p-4 bg-white hover:bg-slate-50 transition-colors"
                    >
                      <span className="font-medium text-slate-600">查看释义</span>
                      <ChevronDown className={clsx("w-5 h-5 text-slate-400 transition-transform duration-300", showMeaning && "rotate-180")} />
                    </button>
                    
                    <AnimatePresence>
                      {showMeaning && (
                        <motion.div 
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          className="overflow-hidden"
                        >
                          <div className="p-6 border-t border-slate-200 flex items-center justify-center gap-3">
                            <span className="px-3 py-1 bg-blue-100 text-blue-700 text-sm font-bold rounded-lg">{currentCard.pos}</span>
                            <span className="text-2xl font-bold text-slate-800">{currentCard.meaning}</span>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* 幽灵按钮 & 骨架屏例句 */}
                  <div className="relative min-h-[80px] flex flex-col items-center justify-center">
                    {!showExample && !isLoadingExample && (
                      <button 
                        onClick={handleShowExample}
                        className="group flex items-center gap-2 px-6 py-3 bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-700 rounded-full font-medium transition-all"
                      >
                        <Ghost className="w-5 h-5 group-hover:animate-bounce" />
                        召唤例句
                      </button>
                    )}

                    {isLoadingExample && (
                      <div className="w-full space-y-3 animate-pulse">
                        <div className="h-4 bg-slate-200 rounded-full w-3/4 mx-auto"></div>
                        <div className="h-4 bg-slate-200 rounded-full w-1/2 mx-auto"></div>
                      </div>
                    )}

                    {showExample && !isLoadingExample && (
                      <motion.div 
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="p-6 bg-blue-50/50 border border-blue-100 rounded-2xl w-full"
                      >
                        <p className="text-lg text-slate-700 italic font-serif">"{displayExample}"</p>
                      </motion.div>
                    )}
                  </div>
                </div>
              </div>

              {/* 底部评价按钮 */}
              <div className="grid grid-cols-2 border-t border-slate-100">
                <button 
                  onClick={() => handleNextCard("left")}
                  className="py-6 flex items-center justify-center gap-3 text-red-500 hover:bg-red-50 transition-colors font-bold text-lg"
                >
                  <X className="w-6 h-6" />
                  不会
                </button>
                <button 
                  onClick={() => handleNextCard("right")}
                  className="py-6 flex items-center justify-center gap-3 text-green-500 hover:bg-green-50 transition-colors font-bold text-lg border-l border-slate-100"
                >
                  <Check className="w-6 h-6" />
                  掌握
                </button>
              </div>
            </motion.div>
          ) : (
            <div className="w-full max-w-4xl mx-auto space-y-8 animate-in fade-in duration-700">
              <div className="text-center text-slate-300">
                <Check className="w-16 h-16 mx-auto mb-4 text-green-500 opacity-80" />
                <h2 className="text-2xl font-bold text-white mb-2">今日卡片已全部复习完毕！</h2>
                <p className="text-slate-400">太棒了，你完成了所有单词的复习任务。</p>
              </div>

              <div className="bg-slate-800/50 backdrop-blur-md rounded-3xl p-8 border border-slate-700 shadow-xl">
                <h3 className="text-xl font-bold text-white mb-6 flex items-center gap-2">
                  <Presentation className="w-5 h-5 text-blue-400" />
                  本节课单词回顾
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {wordList.map((card) => {
                    const status = reviewResults[card.id];
                    const isExpanded = expandedSummaryCardId === card.id;

                    return (
                      <div 
                        key={card.id} 
                        onClick={() => setExpandedSummaryCardId(isExpanded ? null : card.id)}
                        className="p-4 bg-slate-800 rounded-2xl border border-slate-700/50 hover:border-blue-500/50 transition-all cursor-pointer group relative overflow-hidden"
                      >
                        {/* 状态标记 */}
                        <div className="absolute top-4 right-4">
                          {status === "known" && (
                            <span className="flex items-center gap-1 text-xs font-medium text-green-400 bg-green-400/10 px-2 py-1 rounded-full">
                              <Check className="w-3 h-3" /> 掌握
                            </span>
                          )}
                          {status === "unknown" && (
                            <span className="flex items-center gap-1 text-xs font-medium text-red-400 bg-red-400/10 px-2 py-1 rounded-full">
                              <X className="w-3 h-3" /> 需复习
                            </span>
                          )}
                        </div>

                        <div className="flex items-baseline gap-3 mb-3 pr-20">
                          <span className="text-xl font-bold text-white group-hover:text-blue-400 transition-colors">{card.word}</span>
                        </div>
                        <p className="text-sm text-slate-400 italic font-serif">"{card.example}"</p>

                        {/* 点击展开释义区 */}
                        <AnimatePresence>
                          {isExpanded && (
                            <motion.div
                              initial={{ height: 0, opacity: 0, marginTop: 0 }}
                              animate={{ height: "auto", opacity: 1, marginTop: 12 }}
                              exit={{ height: 0, opacity: 0, marginTop: 0 }}
                              className="overflow-hidden"
                            >
                              <div className="pt-3 border-t border-slate-700/50 flex items-center gap-3">
                                <span className="text-xs font-medium text-slate-400 bg-slate-700 px-2 py-0.5 rounded">{card.pos}</span>
                                <span className="text-sm font-medium text-blue-200">{card.meaning}</span>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </div>
              </div>
              
              <div className="flex justify-center">
                <button 
                  onClick={() => setShowEndModal(true)}
                  className="px-8 py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold shadow-lg shadow-blue-500/20 transition-all hover:scale-105"
                >
                  查看最终报告
                </button>
              </div>
            </div>
          )}
        </AnimatePresence>
        )}
      </main>

      {/* 悬浮操作按钮 */}
      {isClassStarted && (
        <div className="absolute bottom-8 left-8">
        <button 
          className="group flex items-center justify-center w-14 h-14 bg-white/10 hover:bg-blue-600 text-white rounded-full backdrop-blur-md border border-white/20 shadow-xl transition-all duration-300 hover:scale-110"
          title="临时加词"
        >
          <Plus className="w-6 h-6 transition-transform duration-300 group-hover:rotate-90" />
        </button>
        </div>
      )}

      {isClassStarted && (
        <div className="absolute bottom-8 right-8">
          <button 
            onClick={() => setShowStoryModal(true)}
            className="group flex items-center justify-center w-14 h-14 bg-white/10 hover:bg-purple-600 text-white rounded-full backdrop-blur-md border border-white/20 shadow-xl transition-all duration-300 hover:scale-110"
            title="课末大故事"
          >
            <Wand2 className="w-6 h-6 transition-transform duration-300 group-hover:animate-bounce" />
          </button>
        </div>
      )}

      {/* 课后大故事模态框 */}
      <AnimatePresence>
        {showStoryModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-sm">
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full overflow-hidden"
            >
              <div className="p-8">
                <div className="flex items-center justify-between mb-8">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 bg-purple-100 rounded-full flex items-center justify-center">
                      <Wand2 className="w-6 h-6 text-purple-600" />
                    </div>
                    <h3 className="text-2xl font-bold text-slate-800">今日词汇故事</h3>
                  </div>
                  <button 
                    onClick={() => setShowStoryModal(false)}
                    className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors"
                  >
                    <X className="w-6 h-6" />
                  </button>
                </div>
                
                <div className="min-h-[200px] p-6 bg-slate-50 border border-slate-100 rounded-2xl relative">
                  {/* 装饰引号 */}
                  <span className="absolute top-4 left-4 text-6xl text-purple-200 font-serif leading-none opacity-50">"</span>
                  <div className="relative z-10 pt-4">
                    {/* 调用打字机组件并高亮生词（这里使用简单的正则高亮，真实业务可根据词库匹配） */}
                    <TypewriterText 
                      text={MOCK_END_STORY} 
                    />
                  </div>
                </div>

                <div className="mt-8 text-center">
                  <button 
                    onClick={() => setShowStoryModal(false)}
                    className="px-8 py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-medium transition-colors"
                  >
                    完成阅读
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 课后总结模态框 */}
      <AnimatePresence>
        {showEndModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-sm">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-white rounded-2xl shadow-2xl max-w-sm w-full overflow-hidden"
            >
              <div className="p-8 text-center">
                <div className="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <Check className="w-8 h-8 text-blue-600" />
                </div>
                <h3 className="text-2xl font-bold text-slate-800 mb-2">课堂已结束</h3>
                <p className="text-slate-500 mb-6">{currentStudent.name} 今天的表现非常出色！</p>
                
                <div className="grid grid-cols-2 gap-4 mb-8">
                  <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                    <p className="text-sm text-slate-500 mb-1 font-medium">学习单词</p>
                    <p className="text-3xl font-bold text-slate-800">{wordList.length}</p>
                  </div>
                  <div className="bg-red-50 p-4 rounded-xl border border-red-100">
                    <p className="text-sm text-red-500 mb-1 font-medium">需要复习</p>
                    <p className="text-3xl font-bold text-red-700">
                      {Object.values(reviewResults).filter(status => status === "unknown").length}
                    </p>
                  </div>
                </div>

                <button 
                  onClick={handleEndClass}
                  className="w-full flex items-center justify-center gap-2 py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-medium transition-colors"
                >
                  <ArrowLeft className="w-5 h-5" />
                  返回看板
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 柔和的 Toast 提示 */}
      <div 
        className={clsx(
          "fixed bottom-8 left-8 flex items-center gap-4 px-5 py-4 bg-white/95 backdrop-blur-md border border-green-100 text-green-800 rounded-2xl shadow-xl transition-all duration-500 z-50",
          toastItem ? "translate-y-0 opacity-100" : "translate-y-10 opacity-0 pointer-events-none"
        )}
      >
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-green-100 rounded-full flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5 text-green-600" />
          </div>
          <p className="font-medium text-slate-700">
            <span className="font-bold text-green-600">叮！</span> 发现熟词 <span className="font-mono text-green-700 bg-green-50 px-1.5 py-0.5 rounded-md">{toastItem?.word}</span>，已自动过滤
          </p>
        </div>
        <div className="flex items-center gap-2 pl-4 border-l border-green-100">
          <button 
            onClick={() => {
              if (toastItem) handleRestoreWord(toastItem.word);
            }}
            className="text-sm font-bold text-blue-600 hover:text-blue-700 hover:bg-blue-50 px-3 py-1.5 rounded-lg transition-colors"
          >
            保留
          </button>
          <button 
            onClick={() => setToastItem(null)}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
