-- make_donors.applescript —— 一次性：从旧报告副本里只留下样板页，另存为小文件，供之后反复整页复制
-- 参数：1 源 .key 路径  2 文稿名  3 保留的页序号（逗号分隔）  4 输出 .key 路径  5 进度日志路径
on run argv
	set srcKey to item 1 of argv
	set docName to item 2 of argv
	set keepArg to item 3 of argv
	set outKey to item 4 of argv
	set logPath to item 5 of argv
	set AppleScript's text item delimiters to ","
	set keepList to text items of keepArg
	set AppleScript's text item delimiters to ""
	set keep to {}
	repeat with k in keepList
		set end of keep to (k as integer)
	end repeat
	set outLog to ""
	tell application id "com.apple.Keynote"
		-- 检测文稿是否已由 shell `open -a` 打开，避免重复发 AppleEvent open 导致 -1712 挂起
		set d to missing value
		try
			set d to document docName
		on error
			try
				set d to document (docName & ".key")
			end try
		end try
		set t0 to (current date)
		if d is missing value then
			do shell script "echo '开始 open' >> " & quoted form of logPath
			with timeout of 3600 seconds
				open POSIX file srcKey
			end timeout
			set outLog to outLog & "open " & ((current date) - t0) & "s; "
			do shell script "echo 'open 完成' >> " & quoted form of logPath
		else
			set outLog to outLog & "已打开(跳过 open); "
			do shell script "echo '文稿已打开，跳过 open' >> " & quoted form of logPath
		end if
		with timeout of 900 seconds
			repeat 240 times
				if d is not missing value then
					if (count of slides of d) > 1 then exit repeat
				end if
				delay 0.5
				try
					set d to document docName
				on error
					try
						set d to document (docName & ".key")
					end try
				end try
			end repeat
		end timeout
		if d is missing value then error "没有打开文稿 " & docName
		set n0 to count of slides of d
		set outLog to outLog & "页数 " & n0 & "; "
		do shell script "echo '文稿就绪 " & n0 & " 页' >> " & quoted form of logPath
		set t0 to (current date)
		repeat with i from n0 to 1 by -1
			if keep does not contain i then
				with timeout of 3600 seconds
					delete slide i of d
				end timeout
			end if
			if i mod 5 is 0 then do shell script "echo '删到第 " & i & " 页' >> " & quoted form of logPath
		end repeat
		set outLog to outLog & "删页 " & ((current date) - t0) & "s，剩 " & (count of slides of d) & " 页; "
		do shell script "echo '删页完成，开始 save' >> " & quoted form of logPath
		set t0 to (current date)
		with timeout of 3600 seconds
			save d in POSIX file outKey
		end timeout
		set outLog to outLog & "save " & ((current date) - t0) & "s"
		do shell script "echo 'save 完成，关闭' >> " & quoted form of logPath
		-- 另存之后 d 这个引用会失效，所以关最前面的文稿
		close front document saving no
	end tell
	return outLog
end run
