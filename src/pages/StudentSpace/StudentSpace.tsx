import { useState, useEffect, useRef } from "react";
import { ArrowLeft, BookOpen, Calendar, ChevronRight, Loader2, PartyPopper, PlayCircle, Plus, UploadCloud, Image as ImageIcon, X, Check, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import clsx from "clsx";
import { supabase } from "../../supabaseClient";
import { useStore } from "../../store/useStore";
import Tesseract, { PSM } from "tesseract.js";
import { cleanOcrText, generateWordDetails } from "../../aiService";

interface MistakeRecord {
  id: string;
  word: string;
  meaning: string;
  example: string;
  last_wrong_date: string;
  status?: string;
}

interface GroupedMistakes {
  [date: string]: MistakeRecord[];
}

export default function StudentSpace() {
  const navigate = useNavigate();
  const { currentStudent } = useStore();
  
  const [isLoading, setIsLoading] = useState(true);
  const [groupedRecords, setGroupedRecords] = useState<GroupedMistakes>({});
  const [dates, setDates] = useState<string[]>([]);
  const [activeDate, setActiveDate] = useState<string | null>("all"); // "all" 表示历史总生词库
  // 额外添加一个状态过滤器：全部 / 未掌握 / 已掌握
  const [statusFilter, setStatusFilter] = useState<"all" | "learning" | "mastered">("all");

  // 批量删除相关状态
  const [isDeleteMode, setIsDeleteMode] = useState(false);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<Set<string>>(new Set());

  // 补充生词弹窗状态
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"text" | "image">("text");
  const [inputText, setInputText] = useState("");
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 抽出 fetchMistakes 为可复用函数，方便保存后刷新
  const fetchMistakes = async (studentId: string) => {
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('student_mistakes')
        .select('*')
        .eq('student_id', studentId)
        .order('last_wrong_date', { ascending: false });

      if (error) throw error;

      if (data && data.length > 0) {
        // --- 开始静默补全历史缺失释义的逻辑 ---
        const needsUpdateRecords = data.filter((r: any) => !r.meaning || r.meaning === "暂无释义" || r.meaning === "点击查看释义 (暂无)");
        
        if (needsUpdateRecords.length > 0) {
          console.log(`发现 ${needsUpdateRecords.length} 个缺失释义的历史单词，开始静默补全...`);
          // 不 await 阻塞渲染，在后台异步补充并重新拉取数据
          (async () => {
            let updated = false;
            for (const record of needsUpdateRecords) {
              try {
                const details = await generateWordDetails(record.word);
                await supabase
                  .from('student_mistakes')
                  .update({ meaning: details.meaning, example: details.example })
                  .eq('id', record.id);
                updated = true;
              } catch (err) {
                console.error(`静默补全历史单词 ${record.word} 失败:`, err);
              }
            }
            // 如果有更新成功的数据，默默重新拉取一遍覆盖当前界面
            if (updated) {
              const { data: newData } = await supabase
                .from('student_mistakes')
                .select('*')
                .eq('student_id', studentId)
                .order('last_wrong_date', { ascending: false });
                
              if (newData) {
                const newGrouped = newData.reduce((acc: GroupedMistakes, record: Record<string, unknown>) => {
                  const dateStr = record.last_wrong_date ? String(record.last_wrong_date).substring(0, 10) : '未知日期';
                  if (!acc[dateStr]) acc[dateStr] = [];
                  acc[dateStr].push({
                    id: String(record.id),
                    word: String(record.word),
                    meaning: record.meaning ? String(record.meaning) : "暂无释义",
                    example: record.example ? String(record.example) : "暂无例句",
                    last_wrong_date: dateStr,
                    status: (record.mistake_count && Number(record.mistake_count) > 0) ? 'learning' : 'mastered'
                  } as unknown as MistakeRecord);
                  return acc;
                }, {});
                setGroupedRecords(newGrouped);
              }
            }
          })();
        }
        // --- 静默补全逻辑结束 ---

        // 按日期分组
        const grouped = data.reduce((acc: GroupedMistakes, record: Record<string, unknown>) => {
          const dateStr = record.last_wrong_date ? String(record.last_wrong_date).substring(0, 10) : '未知日期';
          if (!acc[dateStr]) acc[dateStr] = [];
          acc[dateStr].push({
            id: String(record.id),
            word: String(record.word),
            meaning: record.meaning ? String(record.meaning) : "暂无释义",
            example: record.example ? String(record.example) : "暂无例句",
            last_wrong_date: dateStr,
            status: (record.mistake_count && Number(record.mistake_count) > 0) ? 'learning' : 'mastered' // 通过错误次数判断
          } as unknown as MistakeRecord); // 类型断言简化处理
          return acc;
        }, {});

        setGroupedRecords(grouped);
        setDates(Object.keys(grouped));
      } else {
        setGroupedRecords({});
        setDates([]);
      }
    } catch (err) {
      console.error("获取学习记录失败:", err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!currentStudent) {
      navigate('/dashboard');
      return;
    }
    fetchMistakes(currentStudent.id);
  }, [currentStudent, navigate]);

  // 图片上传与 OCR 处理
  const handleImageUpload = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      alert('请上传图片文件');
      return;
    }

    setIsProcessingImage(true);
    try {
      // 1. Tesseract OCR 识别
      const worker = await Tesseract.createWorker('eng');
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SPARSE_TEXT,
      });
      
      const { data: { text: workerText } } = await worker.recognize(file);
      await worker.terminate();

      if (!workerText.trim()) {
        alert('未能从图片中识别出文字');
        return;
      }

      // 2. AI 清洗提取单词
      const cleanWords = await cleanOcrText(workerText);
      
      // 3. 将提取的单词填入预览框，并切换到文本 Tab 供用户确认
      setInputText(cleanWords);
      setActiveTab("text");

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

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      if (file.type.startsWith('image/')) {
        handleImageUpload(file);
      }
    }
  };

  // 确认导入单词
  const handleImportWords = async () => {
    if (!inputText.trim() || !currentStudent) return;

    setIsSaving(true);
    try {
      const words = inputText
        .split(/[\n,]+/)
        .map(w => w.trim())
        .filter(w => w.length > 0);

      if (words.length === 0) return;
      
      // 去重
      const uniqueWords = Array.from(new Set(words));
      const today = new Date().toISOString().split('T')[0];

      // 批量插入并默认 mistake_count = 1
      for (const word of uniqueWords) {
        const cleanWord = word.toLowerCase();
        
        // 1. 确保存在于 global_words
        const { data: globalData } = await supabase
          .from('global_words')
          .select('id')
          .ilike('word', cleanWord)
          .limit(1);

        if (!globalData || globalData.length === 0) {
          await supabase.from('global_words').insert({ word: cleanWord });
        }

        // 2. 检查 student_mistakes
        const { data: existingRecords } = await supabase
          .from('student_mistakes')
          .select('id, mistake_count, meaning')
          .eq('student_id', currentStudent.id)
          .ilike('word', cleanWord);

        if (!existingRecords || existingRecords.length === 0) {
          // 不存在，尝试自动获取 AI 释义
          let aiMeaning = "暂无释义";
          let aiExample = "暂无例句";
          try {
            const details = await generateWordDetails(cleanWord);
            aiMeaning = details.meaning || aiMeaning;
            aiExample = details.example || aiExample;
          } catch (err) {
            console.error(`导入时自动获取 ${cleanWord} 释义失败:`, err);
          }

          // 插入为未掌握（mistake_count: 1）
          await supabase.from('student_mistakes').insert({
            student_id: currentStudent.id,
            word: cleanWord,
            last_wrong_date: today,
            mistake_count: 1,
            meaning: aiMeaning,
            example: aiExample
          });
        } else {
          // 已存在，重置状态为未掌握并更新日期
          const record = existingRecords[0];
          const updatePayload: any = {
            mistake_count: Math.max(1, record.mistake_count || 1),
            last_wrong_date: today
          };
          
          // 如果没有释义，也顺便补充一下
          if (!record.meaning || record.meaning === "暂无释义" || record.meaning === "点击查看释义 (暂无)") {
            try {
              const details = await generateWordDetails(cleanWord);
              updatePayload.meaning = details.meaning;
              updatePayload.example = details.example;
            } catch (err) {}
          }

          await supabase.from('student_mistakes').update(updatePayload).eq('id', record.id);
        }
      }

      // 导入成功后刷新列表
      setIsModalOpen(false);
      setInputText("");
      await fetchMistakes(currentStudent.id);
      alert(`成功补充 ${uniqueWords.length} 个生词`);
      
    } catch (err) {
      console.error("导入失败:", err);
      alert("导入失败，请检查网络重试");
    } finally {
      setIsSaving(false);
    }
  };

  const getDisplayRecords = () => {
    let records: MistakeRecord[] = [];
    if (activeDate === "all") {
      records = Object.values(groupedRecords).flat();
    } else {
      records = activeDate ? groupedRecords[activeDate] || [] : [];
    }

    // 应用状态过滤
    if (statusFilter !== "all") {
      records = records.filter(r => r.status === statusFilter);
    }
    
    return records;
  };

  const displayRecords = getDisplayRecords();

  const handleBatchDelete = async () => {
    if (selectedDeleteIds.size === 0) return;
    if (!confirm(`确定要从词库中永久删除这 ${selectedDeleteIds.size} 个单词吗？此操作不可恢复。`)) return;
    
    try {
      const { error } = await supabase
        .from('student_mistakes')
        .delete()
        .in('id', Array.from(selectedDeleteIds));
        
      if (error) throw error;
      
      // 重新拉取数据刷新界面，并重置删除模式
      if (currentStudent) {
        await fetchMistakes(currentStudent.id);
        setSelectedDeleteIds(new Set());
        setIsDeleteMode(false);
      }
    } catch (err) {
      console.error("批量删除单词失败:", err);
      alert("批量删除单词失败");
    }
  };

  const toggleRecordSelection = (id: string) => {
    setSelectedDeleteIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(id)) newSet.delete(id);
      else newSet.add(id);
      return newSet;
    });
  };

  const handleDeleteVocab = async (id: string, word: string) => {
    if (!confirm(`确定要从当前学生的总词库中永久删除单词 "${word}" 吗？此操作不可恢复。`)) return;
    try {
      const { error } = await supabase
        .from('student_mistakes')
        .delete()
        .eq('id', id);
      if (error) throw error;
      
      // 重新拉取数据刷新界面
      if (currentStudent) {
        await fetchMistakes(currentStudent.id);
      }
    } catch (err) {
      console.error("删除单词失败:", err);
      alert("删除单词失败");
    }
  };

  if (!currentStudent) return null;

  return (
    <div className="h-full flex flex-col -m-8 bg-slate-50">
      {/* 顶部栏 */}
      <header className="px-8 py-4 border-b border-slate-200 bg-white flex items-center justify-between shrink-0 shadow-sm z-10">
        <div className="flex items-center gap-4">
          <button 
            onClick={() => navigate('/dashboard')}
            className="p-2 -ml-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div 
            className="w-10 h-10 rounded-full flex items-center justify-center text-white font-bold text-lg shadow-sm"
            style={{ backgroundColor: currentStudent.color || "#3B82F6" }}
          >
            {currentStudent.avatar}
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-800">
              {currentStudent.name} <span className="text-slate-400 font-normal">的学习空间</span>
            </h2>
          </div>
        </div>
        <div className="flex items-center gap-3">
                  <button
                    onClick={() => {
                      if (isDeleteMode) {
                        setIsDeleteMode(false);
                        setSelectedDeleteIds(new Set());
                      } else {
                        setIsDeleteMode(true);
                      }
                    }}
                    className={clsx(
                      "flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors shadow-sm border",
                      isDeleteMode 
                        ? "bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200" 
                        : "bg-white text-red-500 border-red-100 hover:bg-red-50"
                    )}
                  >
                    {isDeleteMode ? (
                      <>取消管理</>
                    ) : (
                      <><Trash2 className="w-4 h-4" /> 批量删除</>
                    )}
                  </button>

                  {isDeleteMode ? (
                    <button 
                      onClick={handleBatchDelete}
                      disabled={selectedDeleteIds.size === 0}
                      className="flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-medium rounded-lg transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="w-4 h-4" />
                      确认删除 ({selectedDeleteIds.size})
                    </button>
                  ) : (
                    <>
                      <button 
                        onClick={() => setIsModalOpen(true)}
                        className="flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-lg transition-colors shadow-sm"
                      >
                        <Plus className="w-4 h-4" />
                        补充试卷/课外生词
                      </button>
                      <button 
                        onClick={() => {
                          const today = new Date().toISOString().split('T')[0];
                          useStore.getState().setClassDate(today);
                          navigate('/classroom');
                        }}
                        className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg transition-colors shadow-sm"
                      >
                        <PlayCircle className="w-4 h-4" />
                        开始今日课堂
                      </button>
                    </>
                  )}
                </div>
      </header>

      {/* 内容区: 两栏布局 */}
      <div className="flex-1 flex overflow-hidden">
        
        {/* 左侧边栏: 日期列表 */}
        <aside className="w-64 bg-white border-r border-slate-200 flex flex-col shrink-0 overflow-y-auto">
          <div className="p-4">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3 px-2">课堂记录</h3>
            <nav className="space-y-1">
              <button
                onClick={() => setActiveDate("all")}
                className={clsx(
                  "w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors text-left",
                  activeDate === "all" ? "bg-blue-50 text-blue-700" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                )}
              >
                <BookOpen className={clsx("w-4 h-4", activeDate === "all" ? "text-blue-500" : "text-slate-400")} />
                <span className="flex-1">历史总生词库</span>
              </button>
              
              {dates.map((date) => (
                <button
                  key={date}
                  onClick={() => setActiveDate(date)}
                  className={clsx(
                    "w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors text-left",
                    activeDate === date ? "bg-blue-50 text-blue-700" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  )}
                >
                  <Calendar className={clsx("w-4 h-4", activeDate === date ? "text-blue-500" : "text-slate-400")} />
                  <span className="flex-1">{date}</span>
                  {activeDate === date && <ChevronRight className="w-4 h-4 text-blue-500" />}
                </button>
              ))}
            </nav>
          </div>
        </aside>

        {/* 主展示区 */}
        <main className="flex-1 p-8 overflow-y-auto relative">
          {isLoading ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400">
              <Loader2 className="w-8 h-8 animate-spin mb-4 text-blue-500" />
              <p>加载学习记录中...</p>
            </div>
          ) : dates.length === 0 ? (
            /* 空状态 */
            <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto animate-in fade-in zoom-in duration-500">
              <div className="w-24 h-24 bg-blue-100 rounded-full flex items-center justify-center mb-6 shadow-inner">
                <PartyPopper className="w-12 h-12 text-blue-500" />
              </div>
              <h3 className="text-2xl font-bold text-slate-800 mb-2">暂无学习记录</h3>
              <p className="text-slate-500 mb-8 leading-relaxed">
                {currentStudent.name} 还没有任何错题记录哦。<br/>
                去开启第一节课，带孩子进入英语的世界吧！
              </p>
              <button 
                onClick={() => {
                  const today = new Date().toISOString().split('T')[0];
                  useStore.getState().setClassDate(today);
                  navigate('/classroom');
                }}
                className="flex items-center gap-2 px-8 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold transition-all shadow-lg hover:shadow-xl hover:-translate-y-0.5"
              >
                <PlayCircle className="w-5 h-5" />
                开启第一节课
              </button>
            </div>
          ) : (
            /* 词汇列表 */
            <div className="max-w-4xl mx-auto space-y-6 animate-in fade-in duration-500">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between border-b border-slate-200 pb-4 gap-4">
                <div className="flex items-center gap-3">
                  <h3 className="text-xl font-bold text-slate-800">
                    {activeDate === "all" ? "全部生词记录" : `${activeDate} 词库记录`}
                  </h3>
                  <span className="px-3 py-1 bg-blue-100 text-blue-700 text-sm font-bold rounded-full">
                    共 {displayRecords.length} 词
                  </span>
                </div>
                
                {/* 状态过滤器 */}
                <div className="flex bg-slate-100 p-1 rounded-lg">
                  <button 
                    onClick={() => setStatusFilter("all")}
                    className={clsx("px-3 py-1.5 text-sm font-medium rounded-md transition-colors", statusFilter === "all" ? "bg-white text-slate-800 shadow-sm" : "text-slate-500 hover:text-slate-700")}
                  >
                    全部
                  </button>
                  <button 
                    onClick={() => setStatusFilter("learning")}
                    className={clsx("px-3 py-1.5 text-sm font-medium rounded-md transition-colors", statusFilter === "learning" ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:text-slate-700")}
                  >
                    未掌握
                  </button>
                  <button 
                    onClick={() => setStatusFilter("mastered")}
                    className={clsx("px-3 py-1.5 text-sm font-medium rounded-md transition-colors", statusFilter === "mastered" ? "bg-white text-green-600 shadow-sm" : "text-slate-500 hover:text-slate-700")}
                  >
                    已掌握
                  </button>
                </div>
              </div>

              {displayRecords.length === 0 ? (
                <div className="text-center py-20 text-slate-500">该分类下没有词汇记录。</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {displayRecords.map((record) => (
                    <div 
                      key={record.id} 
                      className={clsx(
                        "p-5 rounded-xl border shadow-sm transition-all relative overflow-hidden",
                        isDeleteMode ? "cursor-pointer" : "",
                        selectedDeleteIds.has(record.id) 
                          ? "bg-red-50 border-red-200" 
                          : "bg-white border-slate-200 hover:shadow-md"
                      )}
                      onClick={() => {
                        if (isDeleteMode) toggleRecordSelection(record.id);
                      }}
                    >
                      {/* 多选框 (删除模式下显示) */}
                      {isDeleteMode && (
                        <div className={clsx(
                          "absolute top-4 right-4 w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors",
                          selectedDeleteIds.has(record.id) ? "border-red-500 bg-red-500" : "border-slate-300 bg-white"
                        )}>
                          {selectedDeleteIds.has(record.id) && <Check className="w-3 h-3 text-white" />}
                        </div>
                      )}

                      {/* 状态标记角标 (非删除模式下显示) */}
                      {!isDeleteMode && (
                        <div className={clsx(
                          "absolute top-0 right-0 px-3 py-1 text-xs font-bold rounded-bl-lg",
                          record.status === 'mastered' ? "bg-green-100 text-green-700" : "bg-blue-100 text-blue-700"
                        )}>
                          {record.status === 'mastered' ? '已掌握' : '未掌握'}
                        </div>
                      )}

                      <div className="flex items-baseline justify-between gap-3 mb-2 pr-16">
                        <span className={clsx(
                          "text-lg font-bold",
                          selectedDeleteIds.has(record.id) ? "text-red-800" : "text-slate-800"
                        )}>
                          {record.word}
                        </span>
                        {/* 旧的单点删除按钮，仅在非批量模式下显示 */}
                        {!isDeleteMode && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteVocab(record.id, record.word);
                            }}
                            className="p-1.5 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                            title="从词库中删除"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      <p className="text-sm font-medium text-blue-600 mb-3">{record.meaning}</p>
                      <p className="text-sm text-slate-500 italic font-serif leading-relaxed">"{record.example}"</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>
      </div>
      {/* 补充生词弹窗 Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl animate-in zoom-in-95 duration-200">
            
            {/* Header */}
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
              <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                <Plus className="w-5 h-5 text-blue-600" />
                补充试卷/课外生词
              </h2>
              <button 
                onClick={() => setIsModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-6 space-y-6">
              {/* Tabs */}
              <div className="flex p-1 bg-slate-100 rounded-lg w-fit mx-auto">
                <button
                  onClick={() => setActiveTab("text")}
                  className={clsx(
                    "px-6 py-2 text-sm font-medium rounded-md transition-colors flex items-center gap-2",
                    activeTab === "text" ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                  )}
                >
                  <BookOpen className="w-4 h-4" />
                  手动输入
                </button>
                <button
                  onClick={() => setActiveTab("image")}
                  className={clsx(
                    "px-6 py-2 text-sm font-medium rounded-md transition-colors flex items-center gap-2",
                    activeTab === "image" ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                  )}
                >
                  <ImageIcon className="w-4 h-4" />
                  拍照/截图识别
                </button>
              </div>

              {/* Tab Content */}
              <div className="mt-4">
                {activeTab === "text" ? (
                  <div className="space-y-3">
                    <label className="text-sm font-bold text-slate-700">生词列表</label>
                    <textarea 
                      value={inputText}
                      onChange={(e) => setInputText(e.target.value)}
                      className="w-full h-48 resize-none border border-slate-200 rounded-xl p-4 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all bg-slate-50"
                      placeholder="输入要补充的生词，例如：&#10;thorough&#10;embarrassed&#10;receipt"
                    />
                  </div>
                ) : (
                  <div className="space-y-4">
                    <label className="text-sm font-bold text-slate-700">上传试卷/截图</label>
                    <div 
                      className={clsx(
                        "relative border-2 border-dashed rounded-xl p-8 text-center transition-all duration-200 h-48 overflow-hidden",
                        "border-slate-300 bg-slate-50 hover:border-blue-400 hover:bg-blue-50/30"
                      )}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={handleDrop}
                    >
                      {/* 隐藏的 input */}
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
                        <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/90 z-20 backdrop-blur-sm">
                          <Loader2 className="w-8 h-8 text-blue-500 animate-spin mb-3" />
                          <p className="text-slate-700 font-medium animate-pulse">正在 AI 智能提取并清洗单词...</p>
                        </div>
                      ) : (
                        <div 
                          onClick={() => fileInputRef.current?.click()}
                          className="absolute inset-0 flex flex-col items-center justify-center space-y-3 cursor-pointer opacity-70 hover:opacity-100 transition-opacity"
                        >
                          <div className="w-12 h-12 rounded-full bg-blue-100 flex items-center justify-center text-blue-500">
                            <UploadCloud className="w-6 h-6" />
                          </div>
                          <p className="text-slate-600 font-medium">点击上传图片，或将图片拖拽至此区域</p>
                          <p className="text-sm text-slate-400">支持 PNG/JPG 格式试卷或书籍照片</p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-3">
              <button 
                onClick={() => setIsModalOpen(false)}
                className="px-5 py-2.5 text-sm font-bold text-slate-500 hover:text-slate-700 hover:bg-slate-200/50 rounded-xl transition-colors"
              >
                取消
              </button>
              <button 
                onClick={handleImportWords}
                disabled={isSaving || !inputText.trim() || activeTab === 'image'} // 图片 tab 没清洗完前不能保存
                className="flex items-center gap-2 px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold rounded-xl transition-colors disabled:bg-slate-300 disabled:cursor-not-allowed shadow-sm"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    保存中...
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    确认导入
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}