// 文件噪音模式：应用内部数据库/缓存/临时文件（文件事件、任务提炼共用）
export const FILE_NOISE_RE =
  /(^|[\\/])(node_modules|\.git|AppData|\.zcode|\.cache|xwechat_files|WeChat Files)([\\/]|$)|(^|[\\/])desktop\.ini$|~\$|\.(tmp|temp|crdownload|part|partial|log|lock|bak|cache|db|db-wal|db-shm|db-journal|sqlite|sqlite-wal|sqlite-shm|sqlite-journal)$|\.$/i
