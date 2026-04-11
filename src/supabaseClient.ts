import { createClient } from '@supabase/supabase-js'
import { generateWordDetails } from './aiService'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('Missing Supabase environment variables. Check your .env.local file.')
}

export const supabase = createClient(supabaseUrl || '', supabaseAnonKey || '')

/**
 * 批量保存或更新学生的错题记录（全量记录+状态标记模式）
 * 1. 确保单词存在于 global_words
 * 2. 如果学生名下没有，则新增（mistake_count 初始可为 0）
 * 3. 可以在点击“掌握/不会”时通过 updateWordStatus 进一步更新状态
 * 
 * @param studentId 学生ID
 * @param words 需要保存的单词数组
 * @param date 当前日期字符串
 */
export const saveMistakes = async (studentId: string, words: string[], date: string) => {
  if (!studentId || words.length === 0) return;

  for (const word of words) {
    const cleanWord = word.trim().toLowerCase();
    if (!cleanWord) continue;

    // --- 1. 同步到 global_words ---
    const { data: globalData } = await supabase
      .from('global_words')
      .select('id')
      .ilike('word', cleanWord)
      .limit(1);

    if (!globalData || globalData.length === 0) {
      const { error: globalInsertError } = await supabase
        .from('global_words')
        .insert({ word: cleanWord });
      if (globalInsertError) console.error(`插入 global_words 失败: ${cleanWord}`, globalInsertError);
    }

    // --- 2. 检查 student_mistakes (作为全量词库) ---
    const { data: existingRecords, error: queryError } = await supabase
      .from('student_mistakes')
      .select('id, mistake_count, meaning')
      .eq('student_id', studentId)
      .ilike('word', cleanWord);

    if (queryError) {
      console.error('查询 student_mistakes 失败:', queryError);
      continue;
    }

    if (!existingRecords || existingRecords.length === 0) {
      // 尝试自动获取 AI 释义
      let aiMeaning = "暂无释义";
      let aiExample = "暂无例句";
      try {
        const details = await generateWordDetails(cleanWord);
        aiMeaning = details.meaning || aiMeaning;
        aiExample = details.example || aiExample;
      } catch (err) {
        console.error(`入库时自动获取 ${cleanWord} 释义失败:`, err);
      }

      // 不存在，插入新记录（全量录入），初始为未学/接触状态
      const { error: insertError } = await supabase
        .from('student_mistakes')
        .insert({
          student_id: studentId,
          word: cleanWord,
          last_wrong_date: date,
          mistake_count: 0,
          meaning: aiMeaning,
          example: aiExample
        });

      if (insertError) {
        console.error(`插入单词 ${cleanWord} 失败:`, insertError);
      } else {
        console.log(`成功全量插入新单词并补全释义: ${cleanWord}`);
      }
    } else {
      // 检查如果已存在但依然没有释义，进行静默补充
      const record = existingRecords[0];
      if (!record.meaning || record.meaning === "暂无释义" || record.meaning === "点击查看释义 (暂无)") {
        try {
          const details = await generateWordDetails(cleanWord);
          await supabase
            .from('student_mistakes')
            .update({
              meaning: details.meaning,
              example: details.example
            })
            .eq('id', record.id);
          console.log(`已存在的记录补充释义成功: ${cleanWord}`);
        } catch (err) {
          console.error(`补全已存在记录 ${cleanWord} 释义失败:`, err);
        }
      }
    }
  }
};

/**
 * 实时更新单词状态（掌握 / 不会）
 * @param studentId 学生 ID
 * @param word 单词
 * @param isKnown 是否掌握（true=掌握，false=不会）
 * @param date 日期
 */
export const updateWordStatus = async (studentId: string, word: string, isKnown: boolean, date: string) => {
  if (!studentId || !word) return;
  const cleanWord = word.trim().toLowerCase();

  const { data: existingRecords } = await supabase
    .from('student_mistakes')
    .select('id, mistake_count')
    .eq('student_id', studentId)
    .ilike('word', cleanWord);

  if (existingRecords && existingRecords.length > 0) {
    const record = existingRecords[0];
    
    // 如果是不会，mistake_count + 1；如果是掌握，重置为 0
    const newCount = isKnown ? 0 : (record.mistake_count || 0) + 1;

    const { error: updateError } = await supabase
      .from('student_mistakes')
      .update({ 
        mistake_count: newCount, 
        last_wrong_date: date
      })
      .eq('id', record.id);

    if (updateError) {
      console.error(`更新单词状态 ${cleanWord} 失败:`, updateError);
    }
  } else {
    // 防御性处理：如果点的时候还没入库，直接插入
    const newCount = isKnown ? 0 : 1;
    await supabase.from('student_mistakes').insert({
      student_id: studentId,
      word: cleanWord,
      last_wrong_date: date,
      mistake_count: newCount
    });
  }
};

/**
 * 核心查重函数：检查学生历史错题及全局词库
 * @param studentId 当前学生ID（如果在全局模式下，可传null）
 * @param word 需要检查的单词
 * @returns 检查结果对象，包含来源(source)、频率(mistakeCount)等信息
 */
export const checkWordHistory = async (studentId: string | null | undefined, word: string) => {
  if (!word || !word.trim()) return null;
  const cleanWord = word.trim().toLowerCase();

  // 1. 如果有学生ID，先查 student_mistakes
  if (studentId) {
    const { data: studentData, error: studentError } = await supabase
      .from('student_mistakes')
      .select('*')
      .eq('student_id', studentId)
      .ilike('word', cleanWord);

    if (studentError) {
      console.error('查询 student_mistakes 失败:', studentError);
    } else if (studentData && studentData.length > 0) {
      // 假设用查到的记录数代表错误频次，如果表里有 mistake_count 字段可直接累加
      const frequency = studentData.reduce((acc, curr) => acc + (curr.mistake_count || 1), 0);
      return {
        status: 'learned',
        source: 'student_mistakes',
        frequency,
        word: cleanWord,
      };
    }
  }

  // 2. 如果没查到，或者没有学生ID，查 global_words 表
  const { data: globalData, error: globalError } = await supabase
    .from('global_words')
    .select('*')
    .ilike('word', cleanWord)
    .limit(1);

  if (globalError) {
    console.error('查询 global_words 失败:', globalError);
  } else if (globalData && globalData.length > 0) {
    return {
      status: 'learned_global',
      source: 'global_words',
      word: cleanWord,
      frequency: 1, // 全局库通常只算1次或者按需
    };
  }

  // 3. 都没有查到，是全新单词
  return {
    status: 'new',
    source: 'none',
    word: cleanWord,
  };
};

