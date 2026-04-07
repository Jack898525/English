import { Plus, Users, BookOpen, AlertCircle, PlayCircle, ArrowRight, X, Loader2, Check, Trash2 } from "lucide-react";
import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import clsx from "clsx";
import { supabase } from "../../supabaseClient";

import { useStore } from "../../store/useStore";
import { useNavigate } from "react-router-dom";

interface Student {
  id: string;
  name: string;
  avatar: string;
  totalWords: number;
  frequentMistakes: string[];
  lastActive: string;
  color?: string;
}

// 提供几款精美的主题颜色供教师选择
const PRESET_COLORS = [
  "#3B82F6", // Blue
  "#8B5CF6", // Purple
  "#EC4899", // Pink
  "#EF4444", // Red
  "#F59E0B", // Amber
  "#10B981", // Green
  "#0EA5E9", // Teal
];

export default function Dashboard() {
  const navigate = useNavigate();
  const { setCurrentStudent } = useStore();
  const [students, setStudents] = useState<Student[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  
  // 弹窗 (Modal) 状态
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"add" | "delete">("add");
  const [isDeleting, setIsDeleting] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState(PRESET_COLORS[0]);

  // 1. 页面加载时：从 Supabase 读取真实列表
  useEffect(() => {
    fetchStudents();
  }, []);

  const fetchStudents = async () => {
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('students')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;

      if (data) {
        // Fetch all mistakes count to calculate totalWords for each student
        const { data: mistakesData, error: mistakesError } = await supabase
          .from('student_mistakes')
          .select('student_id');
          
        if (mistakesError) console.error("读取生词数失败:", mistakesError);

        // Calculate counts
        const wordCounts = (mistakesData || []).reduce((acc: Record<string, number>, curr) => {
          const sid = String(curr.student_id);
          acc[sid] = (acc[sid] || 0) + 1;
          return acc;
        }, {});

        // 将数据库返回的字段映射到我们的前端组件数据结构
        const mappedStudents = data.map((s: Record<string, unknown>) => {
          const sid = String(s.id);
          return {
            id: sid,
            name: String(s.name),
            color: String(s.color || "#3B82F6"),
            // 提取名字首字母大写作为头像缩写
            avatar: s.name ? String(s.name).charAt(0).toUpperCase() : "S", 
            // 用实际的统计数据替换写死的 0
            totalWords: wordCounts[sid] || 0,
            frequentMistakes: Array.isArray(s.frequentMistakes) ? s.frequentMistakes : [],
            lastActive: "刚刚" 
          };
        });
        setStudents(mappedStudents);
      }
    } catch (err) {
      console.error("读取学生列表失败:", err);
    } finally {
      setIsLoading(false);
    }
  };

  // 2. 真实写入逻辑
  const handleSaveStudent = async () => {
    if (!newName.trim()) return;
    setIsDeleting(true); // 这里先临时用 isDeleting 代替 loading 状态
    
    try {
      const { error } = await supabase
        .from('students')
        .insert([
          { 
            name: newName.trim(), 
            // 移除了 color 字段，因为 Supabase 表中没有这个字段
          }
        ]);

      if (error) throw error;

      console.log(`✅ 成功添加新学生: ${newName.trim()}`);
      
      // 成功后关闭弹窗、清空输入框
      setIsModalOpen(false);
      setNewName("");
      setNewColor(PRESET_COLORS[0]);
      
      // 3. 自动重新拉取列表，页面刷新
      await fetchStudents();

    } catch (err) {
      console.error("❌ 插入数据失败:", err);
      // 正确提取错误信息对象中的 details 或 message
      const errorMsg = err instanceof Error ? err.message : (err as Record<string, string>).message || JSON.stringify(err);
      alert(`添加失败: ${errorMsg}\n请检查 Supabase 表结构或权限。`);
    } finally {
      setIsDeleting(false);
    }
  };

  // 4. 删除学生逻辑
  const handleDeleteStudent = async (studentId: string, studentName: string) => {
    if (!window.confirm(`确定要删除学生 ${studentName} 吗？此操作将永久删除该学生及其所有词库记录。`)) {
      return;
    }

    setIsDeleting(true);
    try {
      // 1. 先手动删除该学生所有的错题记录（以防 Supabase 没有设置级联删除 CASCADE）
      const { error: mistakesError } = await supabase
        .from('student_mistakes')
        .delete()
        .eq('student_id', studentId);
        
      if (mistakesError) {
        console.warn("删除错题记录时出现问题或没有错题记录:", mistakesError);
      }

      // 2. 然后再删除该学生本体
      const { error } = await supabase
        .from('students')
        .delete()
        .eq('id', studentId);

      if (error) throw error;

      console.log(`✅ 成功删除学生: ${studentName}`);
      alert(`已成功删除学生 ${studentName}`);
      
      // 刷新列表
      await fetchStudents();
      
      // 如果删除的是当前选中的学生，清空全局状态
      if (useStore.getState().currentStudent?.id === studentId) {
        useStore.getState().setCurrentStudent(null);
      }

    } catch (err) {
      console.error("❌ 删除学生失败:", err);
      alert(`删除失败: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleEnterSpace = (student: Student) => {
    setCurrentStudent({
      id: student.id,
      name: student.name,
      color: student.color,
      avatar: student.avatar
    });
    navigate('/student-space');
  };

  const handleStartClass = (student: Student) => {
    setCurrentStudent({
      id: student.id,
      name: student.name,
      color: student.color,
      avatar: student.avatar
    });
    // 记录当前日期
    const today = new Date().toISOString().split('T')[0];
    useStore.getState().setClassDate(today);
    navigate('/classroom');
  };

  // 渲染加载中骨架屏或提示
  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center h-full min-h-[60vh] text-slate-400">
        <Loader2 className="w-10 h-10 animate-spin mb-4 text-blue-500" />
        <p>正在同步云端学生档案...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 relative">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">我的学生</h2>
          <p className="text-slate-500 mt-1">管理您的学生档案并追踪学习进度</p>
        </div>
        <div className="flex items-center gap-4">
          {/* 右上角添加学生按钮，点击开启 Modal */}
          <button
            onClick={() => setIsModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg transition-colors shadow-sm"
          >
            <Plus className="w-4 h-4" />
            管理学生
          </button>
        </div>
      </div>

      {/* 列表与空状态判断 */}
      {students.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-full min-h-[50vh] text-slate-500 animate-in fade-in duration-500 bg-white rounded-2xl border border-slate-200 border-dashed">
          <div className="w-24 h-24 mb-6 rounded-full bg-blue-50 flex items-center justify-center shadow-inner">
            <Users className="w-12 h-12 text-blue-400" />
          </div>
          <h2 className="text-2xl font-bold text-slate-700 mb-3">暂无学生档案</h2>
          <p className="text-lg text-slate-500 mb-8">请先添加第一位学生，开启您的专属教学之旅吧</p>
          <button 
            onClick={() => setIsModalOpen(true)}
            className="flex items-center gap-2 px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium transition-colors shadow-md hover:shadow-lg"
          >
            <Plus className="w-5 h-5" />
            <span>添加新学生</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
          {students.map((student) => (
            <div 
              key={student.id} 
              className="flex flex-col bg-white rounded-xl border border-slate-200 shadow-sm hover:shadow-md transition-shadow duration-300 overflow-hidden"
            >
              <div className="p-6 border-b border-slate-100 flex items-start gap-4">
                <div 
                  className="w-12 h-12 rounded-full flex items-center justify-center text-white font-bold text-lg shadow-sm shrink-0"
                  style={{ backgroundColor: student.color }} // 动态使用用户选的颜色
                >
                  {student.avatar}
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-bold text-slate-800 text-lg truncate" title={student.name}>
                    {student.name}
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">最后活跃: {student.lastActive}</p>
                </div>
              </div>

              <div className="p-6 flex-1 space-y-4">
                <div className="flex items-center gap-3 text-slate-600 bg-slate-50 p-3 rounded-lg">
                  <BookOpen className="w-5 h-5 text-blue-500 shrink-0" />
                  <div className="flex-1">
                    <p className="text-xs text-slate-500">累计生词数</p>
                    <p className="font-semibold text-slate-800">{student.totalWords.toLocaleString()} 词</p>
                  </div>
                </div>
                
                {student.frequentMistakes.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-sm text-slate-600">
                      <AlertCircle className="w-4 h-4 text-orange-500" />
                      <span className="font-medium">高频错题</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {student.frequentMistakes.map((word, idx) => (
                        <span 
                          key={idx} 
                          className="px-2.5 py-1 bg-orange-50 text-orange-700 text-xs rounded-md border border-orange-100"
                        >
                          {word}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="p-4 bg-slate-50/50 border-t border-slate-100 grid grid-cols-2 gap-3">
                <button 
                  onClick={() => handleEnterSpace(student)}
                  className="flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 hover:text-blue-600 transition-colors"
                >
                  进入空间
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button 
                  onClick={() => handleStartClass(student)}
                  className="flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 shadow-sm transition-colors"
                >
                  <PlayCircle className="w-4 h-4" />
                  开启课堂
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 🚀 精美的添加学生 Modal (使用 Framer Motion) */}
      <AnimatePresence>
        {isModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col"
            >
              <div className="flex items-center justify-between p-6 border-b border-slate-100 bg-white">
                <h3 className="text-xl font-bold text-slate-800">管理学生</h3>
                <button 
                  onClick={() => setIsModalOpen(false)}
                  className="text-slate-400 hover:text-slate-600 transition-colors p-2 rounded-lg hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Tabs */}
              <div className="flex bg-slate-100 p-1 mx-6 mt-6 rounded-lg w-fit">
                <button
                  onClick={() => setActiveTab("add")}
                  className={clsx(
                    "px-6 py-2 text-sm font-medium rounded-md transition-colors",
                    activeTab === "add" ? "bg-white text-blue-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                  )}
                >
                  添加学生
                </button>
                <button
                  onClick={() => setActiveTab("delete")}
                  className={clsx(
                    "px-6 py-2 text-sm font-medium rounded-md transition-colors",
                    activeTab === "delete" ? "bg-white text-red-600 shadow-sm" : "text-slate-500 hover:text-slate-700"
                  )}
                >
                  删除学生
                </button>
              </div>

              {activeTab === "add" ? (
                <div className="p-6 space-y-6 bg-white">
                  {/* 姓名输入框 */}
                  <div className="space-y-2">
                    <label className="block text-sm font-bold text-slate-700">学生姓名</label>
                    <input 
                      type="text" 
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="请输入真实姓名 (如: Alex)"
                      className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none text-slate-800 placeholder-slate-400"
                      autoFocus
                    />
                  </div>

                  {/* 颜色选择器 */}
                  <div className="space-y-3">
                    <label className="block text-sm font-bold text-slate-700">头像主题色</label>
                    <div className="flex flex-wrap gap-3">
                      {PRESET_COLORS.map((color) => (
                        <button
                          key={color}
                          onClick={() => setNewColor(color)}
                          className={clsx(
                            "w-10 h-10 rounded-full flex items-center justify-center transition-all",
                            newColor === color ? "ring-2 ring-offset-2 ring-slate-800 scale-110 shadow-md" : "hover:scale-110 shadow-sm opacity-80 hover:opacity-100"
                          )}
                          style={{ backgroundColor: color }}
                          title="选择此颜色"
                        >
                          {newColor === color && <Check className="w-5 h-5 text-white drop-shadow-md" />}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-slate-400 mt-2">该颜色将用于学生卡片的头像背景，方便您快速识别。</p>
                  </div>
                </div>
              ) : (
                <div className="p-6 bg-white">
                  <div className="space-y-3 max-h-[300px] overflow-y-auto pr-2">
                    {students.length === 0 ? (
                      <div className="text-center text-slate-400 py-8">暂无学生可删除</div>
                    ) : (
                      students.map(student => (
                        <div key={student.id} className="flex items-center justify-between p-3 border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors">
                          <div className="flex items-center gap-3">
                            <div 
                              className="w-10 h-10 rounded-full flex items-center justify-center text-white font-bold"
                              style={{ backgroundColor: student.color }}
                            >
                              {student.avatar}
                            </div>
                            <span className="font-medium text-slate-700">{student.name}</span>
                          </div>
                          <button
                            onClick={() => handleDeleteStudent(student.id, student.name)}
                            disabled={isDeleting}
                            className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50"
                            title="删除该学生"
                          >
                            {isDeleting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Trash2 className="w-5 h-5" />}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {activeTab === "add" && (
                <div className="p-6 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-3">
                  <button 
                    onClick={() => setIsModalOpen(false)}
                    className="px-5 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-800 hover:bg-slate-200/50 rounded-xl transition-colors"
                  >
                    取消
                  </button>
                  <button 
                    onClick={handleSaveStudent}
                    disabled={!newName.trim() || isDeleting}
                    className="flex items-center gap-2 px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-sm font-bold rounded-xl transition-all shadow-sm disabled:cursor-not-allowed"
                  >
                    {isDeleting && <Loader2 className="w-4 h-4 animate-spin" />}
                    {isDeleting ? "正在保存..." : "确认保存"}
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}