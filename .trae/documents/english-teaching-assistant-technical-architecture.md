## 1. 架构设计

```mermaid
graph TD
  A[用户浏览器] --> B[React前端应用]
  B --> C[React Router路由管理]
  B --> D[Tailwind CSS样式]
  B --> E[Supabase SDK]
  E --> F[Supabase认证服务]
  E --> G[Supabase数据库]
  E --> H[Supabase存储服务]

  subgraph "前端层"
    B
    C
    D
  end

  subgraph "服务层"
    E
  end

  subgraph "Supabase后端服务"
    F
    G
    H
  end
```

## 2. 技术描述

* **前端框架**: React\@18 + Tailwind CSS\@3 + Vite

* **路由管理**: React Router\@6

* **初始化工具**: vite-init

* **后端服务**: Supabase (提供认证、数据库、存储服务)

* **状态管理**: React Context + useState/useEffect

* **UI组件库**: Headless UI (可选，用于复杂交互组件)

## 3. 路由定义

| 路由路径       | 页面名称    | 功能描述              |
| ---------- | ------- | ----------------- |
| /          | 学生与词库看板 | 默认首页，展示学生管理和词库概览  |
| /dashboard | 学生与词库看板 | 学生管理、词库统计、学习进度展示  |
| /workshop  | 单词表制作工坊 | 词汇编辑、分类管理、多媒体内容制作 |
| /classroom | 沉浸式互动课堂 | 实时互动教学、游戏化练习、课堂反馈 |
| /login     | 登录页面    | 用户身份验证            |
| /register  | 注册页面    | 新用户注册             |

## 4. 核心组件结构

### 4.1 布局组件

```typescript
// Layout.tsx
interface LayoutProps {
  children: React.ReactNode;
  currentPage: string;
}
```

### 4.2 导航组件

```typescript
// Navigation.tsx
interface NavigationProps {
  menuItems: Array<{
    name: string;
    path: string;
    icon: string;
  }>;
  currentPath: string;
}
```

### 4.3 页面状态管理

```typescript
// PageContext.tsx
interface PageContextType {
  currentPage: string;
  setCurrentPage: (page: string) => void;
  userRole: 'teacher' | 'student';
  isAuthenticated: boolean;
}
```

## 5. 数据模型设计

### 5.1 用户模型

```mermaid
erDiagram
  USER ||--o{ VOCABULARY : creates
  USER ||--o{ STUDENT : manages
  USER ||--o{ CLASSROOM_SESSION : conducts
  
  USER {
    uuid id PK
    string email UK
    string name
    string role
    timestamp created_at
    timestamp updated_at
  }
```

### 5.2 词汇模型

```mermaid
erDiagram
  VOCABULARY ||--o{ VOCABULARY_CATEGORY : belongs_to
  VOCABULARY ||--o{ STUDENT_PROGRESS : tracked_by
  
  VOCABULARY {
    uuid id PK
    string word
    string definition
    string pronunciation
    string example_sentence
    string difficulty_level
    string audio_url
    uuid creator_id FK
    timestamp created_at
  }
```

### 5.3 学生进度模型

```mermaid
erDiagram
  STUDENT ||--o{ STUDENT_PROGRESS : has
  VOCABULARY ||--o{ STUDENT_PROGRESS : relates_to
  
  STUDENT_PROGRESS {
    uuid id PK
    uuid student_id FK
    uuid vocabulary_id FK
    string mastery_level
    integer practice_count
    timestamp last_practiced
    boolean is_mastered
  }
```

## 6. 数据库定义

### 6.1 用户表

```sql
-- 创建用户表
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) UNIQUE NOT NULL,
  name VARCHAR(100) NOT NULL,
  role VARCHAR(20) DEFAULT 'teacher' CHECK (role IN ('teacher', 'student')),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 创建索引
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_role ON users(role);
```

### 6.2 词汇表

```sql
-- 创建词汇表
CREATE TABLE vocabularies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  word VARCHAR(100) NOT NULL,
  definition TEXT NOT NULL,
  pronunciation VARCHAR(255),
  example_sentence TEXT,
  difficulty_level VARCHAR(20) DEFAULT 'medium' CHECK (difficulty_level IN ('easy', 'medium', 'hard')),
  audio_url VARCHAR(500),
  creator_id UUID REFERENCES users(id),
  category VARCHAR(100),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 创建索引
CREATE INDEX idx_vocabularies_word ON vocabularies(word);
CREATE INDEX idx_vocabularies_creator ON vocabularies(creator_id);
CREATE INDEX idx_vocabularies_category ON vocabularies(category);
```

### 6.3 学生进度表

```sql
-- 创建学生进度表
CREATE TABLE student_progress (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID REFERENCES users(id),
  vocabulary_id UUID REFERENCES vocabularies(id),
  mastery_level VARCHAR(20) DEFAULT 'new' CHECK (mastery_level IN ('new', 'learning', 'review', 'mastered')),
  practice_count INTEGER DEFAULT 0,
  last_practiced TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  is_mastered BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE(student_id, vocabulary_id)
);

-- 创建索引
CREATE INDEX idx_progress_student ON student_progress(student_id);
CREATE INDEX idx_progress_vocabulary ON student_progress(vocabulary_id);
CREATE INDEX idx_progress_mastery ON student_progress(mastery_level);
```

## 7. Supabase权限配置

### 7.1 基础权限设置

```sql
-- 授予匿名用户基本读取权限
GRANT SELECT ON vocabularies TO anon;
GRANT SELECT ON users TO anon;

-- 授予认证用户完整权限
GRANT ALL PRIVILEGES ON vocabularies TO authenticated;
GRANT ALL PRIVILEGES ON student_progress TO authenticated;
GRANT ALL PRIVILEGES ON users TO authenticated;
```

### 7.2 RLS (Row Level Security) 策略

```sql
-- 词汇表策略：用户只能查看和编辑自己创建的词汇
ALTER TABLE vocabularies ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own vocabularies" ON vocabularies
  FOR SELECT USING (auth.uid() = creator_id);

CREATE POLICY "Users can insert own vocabularies" ON vocabularies
  FOR INSERT WITH CHECK (auth.uid() = creator_id);

CREATE POLICY "Users can update own vocabularies" ON vocabularies
  FOR UPDATE USING (auth.uid() = creator_id);
```

## 8. 前端项目结构

```
src/
├── components/          # 可复用组件
│   ├── Layout/
│   ├── Navigation/
│   ├── VocabularyCard/
│   └── StudentProgress/
├── pages/              # 页面组件
│   ├── Dashboard/
│   ├── Workshop/
│   └── Classroom/
├── contexts/           # React上下文
├── hooks/             # 自定义Hook
├── services/          # API服务
├── utils/             # 工具函数
└── types/             # TypeScript类型定义
```

