import { NavLink, Outlet } from "react-router-dom";
import { BookOpen, User, LayoutDashboard, Hammer, Presentation } from "lucide-react";
import clsx from "clsx";

export default function Layout() {
  //用于制定三个导航栏，path是相应的实现路径，icon是图标，是从lucide库里面导入的。
  //流程是用户点击导航栏，url变成workshop，路由检测到路径变化，然后渲染组件形成页面
  const navItems = [
    { name: "学生与词库看板", path: "/dashboard", icon: LayoutDashboard },
    { name: "单词表制作工坊", path: "/workshop", icon: Hammer },
    { name: "沉浸式互动课堂", path: "/classroom", icon: Presentation },
  ];

  return (
    //整体布局：flex垂直布局 h-screen 表示高度占满全屏 bg-slate-50 表示背景颜色为灰色 
    <div className="flex flex-col h-screen bg-slate-50 font-sans">
      {/* 顶部导航栏 */}

      <header className="bg-blue-800 text-white shrink-0 shadow-md z-10">

        <div className="h-16 flex items-center justify-between px-6">
          <div className="flex items-center gap-3">
            <BookOpen className="w-6 h-6" />
            <h1 className="text-xl font-bold tracking-wide">English TA System</h1>
          </div>
          <div className="flex items-center gap-4">
            <span className="text-sm font-medium">Teacher Admin</span>
            <div className="w-8 h-8 rounded-full bg-blue-700 flex items-center justify-center border border-blue-600">
              <User className="w-4 h-4" />
            </div>
          </div>
        </div>
        {/* 顶部导航菜单 */}
        //bg-blue-900/40 900表示深蓝色 40表示透明度为40%的半透明 broder-t代表顶部边框 
        <div className="bg-blue-900/40 px-6 py-3 border-t border-blue-700/50 shadow-inner">
          <nav className="flex space-x-4">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.path}
                  to={item.path}
                  className={({ isActive }) =>
                    clsx(
                      "group flex-1 flex items-center justify-center gap-2.5 px-5 py-2.5 text-sm font-medium rounded-lg transition-all duration-300 ease-in-out whitespace-nowrap border border-transparent",
                      "hover:bg-blue-800/60 hover:border-blue-400/30 hover:text-white hover:shadow-sm",
                      isActive
                        ? "bg-white/10 border-white/20 text-white shadow-sm ring-1 ring-black/5"
                        : "text-blue-100/80"
                    )
                  }
                >
                  <Icon className={clsx("w-4 h-4", "transition-transform duration-300 group-hover:scale-110")} />
                  <span>{item.name}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* 主内容区 */}
        <main className="flex-1 p-6 overflow-auto">
          <div className="bg-white rounded-xl shadow-sm border border-slate-100 min-h-full p-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
