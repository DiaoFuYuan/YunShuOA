-- 现场办结登记 phone_number 支持「本网号码/异网号码」等中文标签文案
ALTER TABLE sc_xcbj MODIFY phone_number VARCHAR(50) NOT NULL COMMENT '电话号码(支持手机号/座机/本网号码/异网号码标签)';
