import { UploadCloud, FileText, CheckCircle2, X, Download, LayoutTemplate, Loader2, Image as ImageIcon, Users, BookOpen, Check, Ghost, Trash2 } from "lucide-react";
import { useState, useEffect, useRef } from "react";
import clsx from "clsx";
import { useStore, StudentInfo } from "../../store/useStore";
import { checkWordHistory, saveMistakes, supabase } from "../../supabaseClient";
import Tesseract, { PSM } from "tesseract.js";
import { cleanOcrText, generateWorkshopContent, GeneratedGroupData } from "../../aiService";
import { useReactToPrint } from 'react-to-print';
import { AnimatePresence, motion } from "framer-motion";

// 假数据：提取的单词结果（已废弃不用，直接由 AI 生成结果）

// 假数据：底部故事 (移除了未使用的常量)

export default function Workshop() {
  const { currentStudent, setCurrentStudent } = useStore();
  const [students, setStudents] = useState<StudentInfo[]>([]);
  const [isStudentsLoading, setIsStudentsLoading] = useState(true);

  // 获取所有学生列表用于绑定
  useEffect(() => {
    const fetchStudents = async () => {
      try {
        const { data, error } = await supabase.from('students').select('*').order('created_at', { ascending: false });
        if (error) throw error;
        if (data) {
          const mapped = data.map(s => ({
            id: String(s.id),
            name: String(s.name),
            color: String(s.color || "#3B82F6"),
            avatar: s.name ? String(s.name).charAt(0).toUpperCase() : "S"
          }));
          setStudents(mapped);
        }
      } catch (err) {
        console.error("读取学生列表失败:", err);
      } finally {
        setIsStudentsLoading(false);
      }
    };
    fetchStudents();
  }, []);

  const [isDragging, setIsDragging] = useState(false);
  const [inputText, setInputText] = useState("");
  const [wordsPerGroup, setWordsPerGroup] = useState("10");
  
  const [activeTab, setActiveTab] = useState<"A" | "B">("A");

  // AI 生成的教案数据
  const [generatedGroups, setGeneratedGroups] = useState<GeneratedGroupData[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatingText, setGeneratingText] = useState("");
  const printRef = useRef<HTMLDivElement>(null);

  interface PreviewWord {
    word: string;
    isLearned: boolean;
  }
  const [previewWords, setPreviewWords] = useState<PreviewWord[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // 词库选题模态框相关
  const [showVocabModal, setShowVocabModal] = useState(false);
  const [vocabList, setVocabList] = useState<any[]>([]);
  const [selectedVocabIds, setSelectedVocabIds] = useState<Set<string>>(new Set());
  const [isLoadingVocab, setIsLoadingVocab] = useState(false);
  const [vocabFilter, setVocabFilter] = useState<"all" | "learning" | "mastered">("all");

  // PDF 打印逻辑
  const handlePrint = useReactToPrint({
    contentRef: printRef,
    documentTitle: '单词表制作工坊_背诵资料',
    pageStyle: `
      @page { size: A4; margin: 20mm; }
      @media print {
        body { -webkit-print-color-adjust: exact; }
      }
    `
  });
  // 监听输入文本变化，提取生词并查重 (完全废弃：改为点击按钮提取并分析)
  // 移除这段代码

  const handleRemovePreviewWord = (wordToRemove: string) => {
    setPreviewWords(prev => prev.filter(w => w.word !== wordToRemove));
  };

  // 纯净提取阶段与比对阶段
  const handleAnalyzeText = async () => {
    const extracted = (inputText.match(/[a-zA-Z]+/g) || [])
      .map(w => w.toLowerCase());
      
    if (!currentStudent || extracted.length === 0) {
      alert("未提取到任何单词，请先输入单词或确保绑定了学生！");
      return;
    }

    const uniqueWords = Array.from(new Set(extracted));
    setIsAnalyzing(true);
    
    try {
      // 仅查询该学生在 student_mistakes 表中的记录进行熟词标记
      const { data, error } = await supabase
        .from('student_mistakes')
        .select('word')
        .eq('student_id', currentStudent.id)
        .in('word', uniqueWords);
        
      if (error) throw error;
      
      const learnedSet = new Set((data || []).map(r => String(r.word).toLowerCase()));
      
      const newPreviewWords = uniqueWords.map(w => ({
        word: w,
        isLearned: learnedSet.has(w)
      }));
      
      setPreviewWords(newPreviewWords);
      
      const learnedCount = newPreviewWords.filter(w => w.isLearned).length;
      if (learnedCount > 0) {
        // 轻量提示，不中断流程
        setToastMessage(`发现 ${learnedCount} 个单词已在您的词库中`);
        setTimeout(() => setToastMessage(null), 3000);
      }
    } catch (err) {
      console.error("分析单词失败:", err);
      alert("分析失败，请检查网络或重试。");
    } finally {
      setIsAnalyzing(false);
    }
  };

  // 正式执行生成
  const handleGenerate = async () => {
    if (!currentStudent || previewWords.length === 0) return;
    
    const validWords = previewWords.map(w => w.word);
    const today = new Date().toISOString().split('T')[0];
    
    setIsGenerating(true);
    setGeneratingText("准备生成中...");
    try {
      // 1. 将有效单词按 wordsPerGroup 分组
      const groupSize = parseInt(wordsPerGroup, 10) || 10;
      const chunks = [];
      for (let i = 0; i < validWords.length; i += groupSize) {
        chunks.push(validWords.slice(i, i + groupSize));
      }

      // 2. 逐组调用 AI 生成教案（串行 for...of 循环避免限流）
      const generatedResults: GeneratedGroupData[] = [];
      let currentGroupIndex = 1;
      for (const chunk of chunks) {
        const text = `正在生成第 ${currentGroupIndex}/${chunks.length} 组，请耐心等待...`;
        console.log(text);
        setGeneratingText(text);
        
        const result = await generateWorkshopContent(chunk);
        generatedResults.push(result);
        currentGroupIndex++;
      }

      // 3. 生成成功后，再一次性把这些生词静默写入 student_mistakes 表
      setGeneratingText("正在保存数据...");
      await saveMistakes(currentStudent.id, validWords, today);
      console.log(`成功从工坊同步 ${validWords.length} 个单词到数据库`);

      setGeneratedGroups(generatedResults);
      alert(`🎉 成功生成 ${generatedResults.length} 组定制教案！`);
      
    } catch (err) {
      console.error('完整报错对象:', err);
      alert("生成失败，请检查网络或重试。");
    } finally {
      setIsGenerating(false);
      setGeneratingText("");
    }
  };

  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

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
      
      // 4. 将提取的单词追加到输入框
      setInputText(prev => prev ? `${prev}\n${cleanWords}` : cleanWords);

    } catch (err) {
      console.error("图片处理失败:", err);
      alert("图片处理失败: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIsProcessingImage(false);
      // 清空 input 值，允许重复上传同一张图片
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  // 词库选题模态框逻辑
  const handleOpenVocabModal = async () => {
    if (!currentStudent) return;
    setShowVocabModal(true);
    setIsLoadingVocab(true);
    try {
      const { data, error } = await supabase
        .from('student_mistakes')
        .select('*')
        .eq('student_id', currentStudent.id)
        .order('last_wrong_date', { ascending: false });
      if (error) throw error;
      setVocabList(data || []);
      setSelectedVocabIds(new Set()); // Reset selection
    } catch (err) {
      console.error("获取词库失败:", err);
      alert("获取词库失败");
    } finally {
      setIsLoadingVocab(false);
    }
  };

  const filteredVocabList = vocabList.filter(item => {
    if (vocabFilter === "all") return true;
    const isMastered = !item.mistake_count || Number(item.mistake_count) === 0;
    if (vocabFilter === "mastered") return isMastered;
    if (vocabFilter === "learning") return !isMastered;
    return true;
  });

  const handleConfirmVocabSelection = () => {
    const selectedWords = vocabList.filter(v => selectedVocabIds.has(v.id)).map(v => v.word);
    if (selectedWords.length === 0) {
      alert("请至少选择一个单词");
      return;
    }
    const newText = selectedWords.join('\n');
    setInputText(prev => prev ? `${prev}\n${newText}` : newText);
    setShowVocabModal(false);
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
    setIsDragging(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      if (file.type.startsWith('image/')) {
        handleImageUpload(file);
      }
    }
  };

  return (
    <div className="h-full flex flex-col -m-8">
      {/* 顶部标题栏 */}
      <div className="px-8 py-6 border-b border-slate-200 bg-white shrink-0">
        <h2 className="text-2xl font-bold text-slate-800">单词表制作工坊</h2>
        <p className="text-slate-500 mt-1">智能提取文章生词，一键生成精美打印版</p>
      </div>

      {/* Split View 两栏布局 */}
      <div className="flex-1 flex overflow-hidden">
        {/* 左侧：输入与配置区 */}
        <div className="w-1/2 flex flex-col border-r border-slate-200 bg-slate-50/50">
          <div className="flex-1 overflow-y-auto p-8 space-y-8">
            
            {/* 顶部标题与学生绑定选择器 */}
            <div className="flex items-center justify-between border-b border-slate-200 pb-6">
              <div>
                <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                  <FileText className="w-5 h-5 text-blue-600" />
                  导入源文本
                </h2>
                <p className="text-sm text-slate-500 mt-1">支持文本、图片解析并自动提取生词</p>
              </div>

              {/* 学生绑定选择器 */}
              <div className="flex items-center gap-3 bg-white border border-slate-200 px-3 py-2 rounded-xl shadow-sm">
                <Users className="w-4 h-4 text-slate-400" />
                <select
                  value={currentStudent?.id || ""}
                  onChange={(e) => {
                    const student = students.find(s => s.id === e.target.value);
                    if (student) {
                      setCurrentStudent(student);
                    } else {
                      setCurrentStudent(null);
                    }
                  }}
                  disabled={isStudentsLoading}
                  className="bg-transparent text-sm font-bold text-slate-700 outline-none cursor-pointer"
                >
                  <option value="" disabled>请选择绑定学生...</option>
                  {students.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* 拖拽输入区 */}
            <div className="space-y-3 relative">
              {/* 如果没有绑定学生，显示遮罩层提示 */}
              {!currentStudent && (
                <div className="absolute inset-0 z-30 bg-slate-50/80 backdrop-blur-sm flex flex-col items-center justify-center rounded-xl border border-blue-100 shadow-sm">
                  <div className="w-12 h-12 bg-blue-100 rounded-full flex items-center justify-center mb-3">
                    <Users className="w-6 h-6 text-blue-600" />
                  </div>
                  <h3 className="text-lg font-bold text-slate-800 mb-1">请先绑定学生</h3>
                  <p className="text-sm text-slate-500 text-center max-w-xs">
                    单词表制作需要与学生档案绑定，以便查重并同步生成的词库记录。
                  </p>
                </div>
              )}

              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-slate-700 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-blue-600" />
                  源文本输入
                </h3>
                <div className="flex items-center gap-4">
                  <span className="text-sm font-bold text-slate-500">
                    已提取: {inputText.match(/[a-zA-Z]+/g)?.length || 0} 词
                  </span>
                  <button 
                    onClick={handleAnalyzeText}
                    disabled={!currentStudent || isAnalyzing}
                    className={clsx(
                      "text-sm font-medium px-3 py-1.5 rounded-md transition-colors flex items-center gap-1.5",
                      currentStudent && !isAnalyzing ? "text-blue-600 hover:text-blue-700 bg-blue-50" : "text-slate-400 bg-slate-100 cursor-not-allowed"
                    )}
                  >
                    {isAnalyzing && <Loader2 className="w-4 h-4 animate-spin" />}
                    {isAnalyzing ? "分析中..." : "分析并提取生词"}
                  </button>
                </div>
              </div>
              
              <div 
                className={clsx(
                  "relative border-2 border-dashed rounded-xl p-8 text-center transition-all duration-200 h-48 overflow-hidden",
                  isDragging ? "border-blue-500 bg-blue-50/50" : "border-slate-300 bg-white hover:border-slate-400"
                )}
                onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
              >
                <textarea 
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  className="absolute inset-0 w-full h-full resize-none bg-transparent p-4 outline-none z-10" 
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
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/80 z-20 backdrop-blur-sm">
                    <Loader2 className="w-8 h-8 text-blue-500 animate-spin mb-3" />
                    <p className="text-slate-700 font-medium animate-pulse">正在 AI 智能提取并清洗单词...</p>
                  </div>
                ) : !inputText && (
                  <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center space-y-3 opacity-50 z-0">
                    <div className="flex gap-4">
                      <div className="w-12 h-12 rounded-full bg-blue-50 flex items-center justify-center text-blue-500">
                        <UploadCloud className="w-6 h-6" />
                      </div>
                      <div className="w-12 h-12 rounded-full bg-purple-50 flex items-center justify-center text-purple-500">
                        <ImageIcon className="w-6 h-6" />
                      </div>
                    </div>
                    <p className="text-slate-600 font-medium">将文章内容粘贴或拖拽图片至此区域</p>
                    <p className="text-sm text-slate-400">支持拖拽 .png, .jpg 自动 OCR 识别</p>
                  </div>
                )}
              </div>
              <div className="flex justify-between items-center mt-2">
                <button 
                  onClick={handleOpenVocabModal}
                  disabled={isProcessingImage}
                  className="text-sm flex items-center gap-1.5 font-medium text-slate-500 hover:text-purple-600 transition-colors"
                >
                  <BookOpen className="w-4 h-4" />
                  从词库中选题
                </button>
                 <button 
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isProcessingImage}
                  className="text-sm flex items-center gap-1.5 font-medium text-slate-500 hover:text-blue-600 transition-colors"
                >
                  <ImageIcon className="w-4 h-4" />
                  手动上传图片识别
                </button>
              </div>
            </div>

            {/* 排版配置 */}
            <div className="flex items-center justify-between mt-4">
              <h3 className="font-semibold text-slate-700 flex items-center gap-2">
                <LayoutTemplate className="w-4 h-4 text-blue-600" />
                排版选项
              </h3>
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-lg">
                <span className="text-sm text-slate-600">每组</span>
                <select 
                  value={wordsPerGroup}
                  onChange={(e) => setWordsPerGroup(e.target.value)}
                  className="bg-transparent text-sm font-bold text-slate-700 outline-none cursor-pointer"
                >
                  <option value="10">10 个单词</option>
                  <option value="20">20 个单词</option>
                  <option value="25">25 个单词</option>
                  <option value="30">30 个单词</option>
                  <option value="35">35 个单词</option>
                  <option value="40">40 个单词</option>
                </select>
              </div>
            </div>

            {/* 待处理单词清单 */}
            {previewWords.length > 0 && (
              <div className="mt-8 border-t border-slate-200 pt-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-semibold text-slate-700 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-blue-600" />
                    待处理单词清单
                  </h3>
                  <span className="text-sm font-medium text-slate-500">
                    共 {previewWords.length} 词
                  </span>
                </div>
                
                <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm max-h-60 overflow-y-auto">
                  <div className="flex flex-wrap gap-2">
                    {previewWords.map((w, idx) => (
                      <div 
                        key={idx}
                        className={clsx(
                          "flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-sm",
                          w.isLearned 
                            ? "bg-amber-50 border-amber-200 text-amber-700" 
                            : "bg-blue-50 border-blue-200 text-blue-700"
                        )}
                      >
                        <span className="font-medium">{w.word}</span>
                        <span className={clsx(
                          "text-[10px] px-1.5 py-0.5 rounded-md",
                          w.isLearned ? "bg-amber-100 text-amber-800" : "bg-blue-100 text-blue-800"
                        )}>
                          {w.isLearned ? "熟词" : "新词"}
                        </span>
                        <button
                          onClick={() => handleRemovePreviewWord(w.word)}
                          className={clsx(
                            "ml-1 p-0.5 rounded-full transition-colors",
                            w.isLearned ? "hover:bg-amber-200" : "hover:bg-blue-200"
                          )}
                          title="删除"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-6 flex justify-end">
                  <button
                    onClick={handleGenerate}
                    disabled={isGenerating || previewWords.length === 0}
                    className="flex items-center gap-2 px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-sm transition-all disabled:bg-slate-300 disabled:cursor-not-allowed"
                  >
                    {isGenerating && <Loader2 className="w-4 h-4 animate-spin" />}
                    {isGenerating ? (generatingText || "正在生成...") : "开始生成 A/B 版"}
                  </button>
                </div>
              </div>
            )}

          </div>
        </div>

        {/* 右侧：预览区 */}
        <div className="w-1/2 flex flex-col bg-slate-100 relative">
          {/* Tab 切换与打印按钮 */}
          <div className="flex items-center justify-between p-4 shrink-0 bg-white/50 backdrop-blur-sm border-b border-slate-200 sticky top-0 z-10">
            <div className="flex p-1 space-x-1 bg-slate-200/60 rounded-xl mx-auto relative z-10">
              <button
                onClick={() => setActiveTab("A")}
                className={clsx(
                  "px-6 py-2 text-sm font-medium rounded-lg transition-all duration-200",
                  activeTab === "A" ? "bg-white text-blue-700 shadow-sm" : "text-slate-600 hover:text-slate-800 hover:bg-white/50"
                )}
              >
                纯净背诵版 A
              </button>
              <button
                onClick={() => setActiveTab("B")}
                className={clsx(
                  "px-6 py-2 text-sm font-medium rounded-lg transition-all duration-200",
                  activeTab === "B" ? "bg-white text-blue-700 shadow-sm" : "text-slate-600 hover:text-slate-800 hover:bg-white/50"
                )}
              >
                全解答案版 B
              </button>
            </div>

            <button 
                onClick={() => handlePrint()}
                disabled={generatedGroups.length === 0}
                className="absolute right-4 flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-blue-600 text-white text-sm font-bold rounded-lg transition-colors shadow-sm disabled:bg-slate-300 disabled:cursor-not-allowed z-10"
              >
                <Download className="w-4 h-4" />
                导出 PDF
              </button>
          </div>

          {/* A4 纸张预览容器 - PDF 打印区域 */}
          <div className="flex-1 overflow-y-auto p-8 pb-32">
            <div 
              ref={printRef}
              className="bg-white mx-auto shadow-sm border border-slate-200" 
              style={{ width: "210mm", minHeight: "297mm", padding: "20mm" }}
            >
              <h1 className="text-2xl font-bold text-center text-slate-800 mb-8 border-b-2 border-slate-800 pb-4">
                {currentStudent ? `${currentStudent.name} 的专属词汇表` : "专属词汇表"}
              </h1>

              {generatedGroups.length === 0 ? (
                <div className="text-center text-slate-400 mt-20 flex flex-col items-center">
                  <LayoutTemplate className="w-12 h-12 mb-4 opacity-20" />
                  <p>左侧提取生词后，AI 将在此自动排版生成精美内容</p>
                </div>
              ) : (
                <div className="space-y-12 text-slate-800">
                  {generatedGroups.map((group, groupIdx) => (
                    <div key={groupIdx} className="break-inside-avoid">
                      <h2 className="text-lg font-bold mb-4 flex items-center gap-2">
                        <span className="bg-slate-800 text-white w-6 h-6 rounded-full flex items-center justify-center text-sm">
                          {groupIdx + 1}
                        </span>
                        Group {groupIdx + 1}
                      </h2>
                      {/* 单词列表 */}
                      <div className="space-y-4 mb-6">
                        {group.words.map((w, wIdx) => (
                          <div key={wIdx} className="break-inside-avoid pl-2">
                            {activeTab === "A" ? (
                              <div className="text-base leading-relaxed">
                                <span className="font-bold font-serif">{w.word}</span>
                                <span className="mx-2"> </span>
                                <span className="italic font-serif text-slate-700">{w.example_en}</span>
                              </div>
                            ) : (
                              <div className="text-base leading-relaxed mb-2 bg-slate-50 p-3 rounded-lg border border-slate-100">
                                <div className="mb-1">
                                  <span className="font-bold text-lg font-serif text-blue-900">{w.word}</span>
                                  <span className="ml-3 text-slate-600 text-sm font-medium">{w.translation}</span>
                                </div>
                                <div className="text-slate-800 italic font-serif">{w.example_en}</div>
                                <div className="text-slate-500 text-sm mt-0.5">{w.example_zh}</div>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>

                      {/* 故事区域 */}
                      <div className="break-inside-avoid mt-6 bg-blue-50/50 p-6 rounded-xl border border-blue-100/50 relative">
                        <div className="absolute top-0 left-6 -translate-y-1/2 bg-white px-2 text-xs font-bold text-blue-400 uppercase tracking-widest">
                          Story Time
                        </div>
                        <p className="font-serif leading-loose text-slate-800 text-justify">
                          {group.story_en}
                        </p>
                        {activeTab === "B" && (
                          <p className="text-slate-600 text-sm mt-4 pt-4 border-t border-blue-100/50 leading-relaxed">
                            {group.story_zh}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 词库选题模态框 */}
      <AnimatePresence>
        {showVocabModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-sm">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-white rounded-3xl shadow-2xl max-w-3xl w-full flex flex-col overflow-hidden max-h-[85vh]"
            >
              {/* Header */}
              <div className="flex items-center justify-between p-6 border-b border-slate-100 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-purple-100 rounded-full flex items-center justify-center">
                    <BookOpen className="w-5 h-5 text-purple-600" />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-slate-800">从词库中选择单词</h3>
                    <p className="text-sm text-slate-500">
                      已选择 {selectedVocabIds.size} 个单词
                    </p>
                  </div>
                </div>
                <button 
                  onClick={() => setShowVocabModal(false)}
                  className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              {/* 过滤 Tabs */}
              <div className="flex items-center gap-2 px-6 py-3 border-b border-slate-100 bg-slate-50/50">
                {(["all", "learning", "mastered"] as const).map((filter) => (
                  <button
                    key={filter}
                    onClick={() => setVocabFilter(filter)}
                    className={clsx(
                      "px-4 py-1.5 rounded-full text-sm font-medium transition-colors",
                      vocabFilter === filter
                        ? "bg-purple-100 text-purple-700"
                        : "text-slate-500 hover:bg-slate-100"
                    )}
                  >
                    {filter === "all" ? "全部" : filter === "learning" ? "未掌握" : "已掌握"}
                  </button>
                ))}
              </div>

              {/* Content */}
              <div className="flex-1 overflow-y-auto p-6 bg-slate-50">
                {isLoadingVocab ? (
                  <div className="flex flex-col items-center justify-center h-48 text-slate-400">
                    <Loader2 className="w-8 h-8 animate-spin mb-4 text-purple-500" />
                    <p>正在加载词库数据...</p>
                  </div>
                ) : filteredVocabList.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-48 text-slate-400">
                    <Ghost className="w-12 h-12 mb-4 text-slate-300" />
                    <p>该分类下暂无单词记录</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {filteredVocabList.map(item => {
                      const isSelected = selectedVocabIds.has(item.id);
                      const isMastered = !item.mistake_count || Number(item.mistake_count) === 0;
                      return (
                        <div 
                          key={item.id}
                          className={clsx(
                            "flex items-center justify-between p-4 rounded-2xl border transition-all cursor-pointer relative overflow-hidden",
                            isSelected 
                              ? "bg-purple-50 border-purple-200 shadow-sm" 
                              : "bg-white border-slate-200 hover:border-purple-200 hover:shadow-sm"
                          )}
                          onClick={() => {
                            setSelectedVocabIds(prev => {
                              const newSet = new Set(prev);
                              if (newSet.has(item.id)) newSet.delete(item.id);
                              else newSet.add(item.id);
                              return newSet;
                            });
                          }}
                        >
                          {/* 状态角标 */}
                          <div className={clsx(
                            "absolute top-0 right-0 px-2 py-0.5 text-[10px] font-bold rounded-bl-lg",
                            isMastered ? "bg-green-100 text-green-700" : "bg-blue-100 text-blue-700"
                          )}>
                            {isMastered ? '已掌握' : '未掌握'}
                          </div>

                          <div className="flex items-center gap-4 flex-1 overflow-hidden mt-2">
                            <div className={clsx(
                              "w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors",
                              isSelected ? "border-purple-500 bg-purple-500" : "border-slate-300"
                            )}>
                              {isSelected && <Check className="w-3 h-3 text-white" />}
                            </div>
                            <div className="min-w-0">
                              <h4 className="font-bold text-slate-800 truncate">{item.word}</h4>
                              <p className="text-xs text-slate-500 truncate">
                                {item.meaning && item.meaning !== "暂无释义" ? item.meaning : "未获取释义"}
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="p-6 border-t border-slate-100 bg-white flex justify-between items-center shrink-0">
                <button
                  onClick={() => {
                    const currentFilteredIds = new Set(filteredVocabList.map(v => v.id));
                    // 检查当前过滤列表是否全部都被选中了
                    const allFilteredSelected = Array.from(currentFilteredIds).every(id => selectedVocabIds.has(id));
                    
                    setSelectedVocabIds(prev => {
                      const newSet = new Set(prev);
                      if (allFilteredSelected) {
                        // 如果全选了，就取消当前列表的选中状态
                        currentFilteredIds.forEach(id => newSet.delete(id));
                      } else {
                        // 否则把当前列表的都选中
                        currentFilteredIds.forEach(id => newSet.add(id));
                      }
                      return newSet;
                    });
                  }}
                  className="text-sm font-medium text-purple-600 hover:text-purple-700"
                >
                  {filteredVocabList.every(v => selectedVocabIds.has(v.id)) && filteredVocabList.length > 0 ? "取消全选 (当前列表)" : "全选 (当前列表)"}
                </button>

                <button
                  onClick={handleConfirmVocabSelection}
                  disabled={selectedVocabIds.size === 0}
                  className="flex items-center gap-2 px-8 py-3 bg-purple-600 hover:bg-purple-700 text-white rounded-xl font-bold shadow-lg shadow-purple-500/20 transition-all hover:-translate-y-0.5 disabled:opacity-50 disabled:hover:translate-y-0 disabled:cursor-not-allowed"
                >
                  <Check className="w-5 h-5" />
                  确认导入
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 柔和的 Toast 提示 */}
      <div 
        className={clsx(
          "fixed bottom-8 left-8 flex items-center gap-4 px-5 py-4 bg-white/95 backdrop-blur-md border border-amber-100 text-amber-800 rounded-2xl shadow-xl transition-all duration-500 z-50",
          toastMessage ? "translate-y-0 opacity-100" : "translate-y-10 opacity-0 pointer-events-none"
        )}
      >
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-amber-100 rounded-full flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5 text-amber-600" />
          </div>
          <p className="font-medium text-slate-700">
            {toastMessage}
          </p>
        </div>
        <div className="flex items-center gap-2 pl-4 border-l border-amber-100">
          <button 
            onClick={() => setToastMessage(null)}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
