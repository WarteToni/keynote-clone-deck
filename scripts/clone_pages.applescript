-- clone_pages.applescript —— 第一步：把旧报告里的样板页整页复制出来，按顺序排好，删掉其余旧页，另存为中间文件
-- 相当于手工做法里的“复制去年的页 → 另存为今年的文件”
-- 参数：1 源 .key 路径  2 文稿名  3 样板页序号（逗号分隔，按目标顺序）  4 输出 .key 路径
on run argv
	set srcKey to item 1 of argv
	set docName to item 2 of argv
	set donorArg to item 3 of argv
	set outKey to item 4 of argv
	set AppleScript's text item delimiters to ","
	set donors to text items of donorArg
	set AppleScript's text item delimiters to ""
	set outLog to ""
	tell application id "com.apple.Keynote"
		open POSIX file srcKey
		set d to missing value
		with timeout of 900 seconds
			repeat 120 times
				delay 0.5
				try
					set d to document docName
				on error
					try
						set d to document (docName & ".key")
					end try
				end try
				if d is not missing value then
					if (count of slides of d) > 1 then exit repeat
				end if
			end repeat
		end timeout
		if d is missing value then error "没有打开文稿 " & docName
		set n0 to count of slides of d
		set outLog to outLog & "打开: 页数 " & n0 & "; "
		repeat with aDonor in donors
			set n to (aDonor as integer)
			if n < 1 or n > n0 then error "样板页序号越界: " & n
			set t0 to (current date)
			with timeout of 1800 seconds
				duplicate slide n of d to end of slides of d
			end timeout
			set outLog to outLog & "复制第" & n & "页 " & ((current date) - t0) & "s; "
		end repeat
		set nTotal to count of slides of d
		if nTotal is not n0 + (count of donors) then error "复制后页数不符: " & nTotal
		set t0 to (current date)
		with timeout of 1800 seconds
			repeat n0 times
				delete slide 1 of d
			end repeat
		end timeout
		set outLog to outLog & "删旧页 " & ((current date) - t0) & "s; "
		set finalCount to count of slides of d
		set t0 to (current date)
		with timeout of 1800 seconds
			save d in POSIX file outKey
		end timeout
		set outLog to outLog & "另存 " & ((current date) - t0) & "s; 输出页数 " & finalCount
		-- 另存之后 d 这个引用会失效，所以关最前面的文稿
		close front document saving no
	end tell
	return outLog
end run
