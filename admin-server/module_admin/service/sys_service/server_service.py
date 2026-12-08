import csv
import re
import shutil
import subprocess
from io import StringIO
import os
import platform
import psutil
import socket
import time
from module_admin.entity.vo.sys_vo.server_vo import (
    AcceleratorDevice,
    CpuInfo,
    MemoryInfo,
    PyInfo,
    ServerMonitorModel,
    SysFiles,
    SysInfo,
)
from utils.common_util import bytes2human


class ServerService:
    """
    服务监控模块服务层
    """

    @staticmethod
    def _get_nvidia_gpu_devices() -> list[AcceleratorDevice]:
        if not shutil.which('nvidia-smi'):
            return []
        cmd = [
            'nvidia-smi',
            '--query-gpu=index,name,memory.total,memory.used,memory.free,utilization.gpu,temperature.gpu',
            '--format=csv,noheader,nounits',
        ]
        try:
            res = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=2,
                check=False,
            )
        except Exception:
            return []

        if res.returncode != 0:
            return []
        content = (res.stdout or '').strip()
        if not content:
            return []

        devices: list[AcceleratorDevice] = []
        for row in csv.reader(StringIO(content)):
            if len(row) < 7:
                continue
            (
                index_raw,
                name_raw,
                mem_total_mb_raw,
                mem_used_mb_raw,
                mem_free_mb_raw,
                util_raw,
                temp_raw,
            ) = [cell.strip() for cell in row[:7]]

            def _to_int(val: str):
                try:
                    return int(float(val))
                except Exception:
                    return None

            def _to_float(val: str):
                try:
                    return float(val)
                except Exception:
                    return None

            mem_total_mb = _to_int(mem_total_mb_raw)
            mem_used_mb = _to_int(mem_used_mb_raw)
            mem_free_mb = _to_int(mem_free_mb_raw)
            devices.append(
                AcceleratorDevice(
                    index=_to_int(index_raw),
                    name=name_raw or None,
                    mem_total=bytes2human(mem_total_mb * 1024 * 1024) if mem_total_mb is not None else None,
                    mem_used=bytes2human(mem_used_mb * 1024 * 1024) if mem_used_mb is not None else None,
                    mem_free=bytes2human(mem_free_mb * 1024 * 1024) if mem_free_mb is not None else None,
                    utilization=_to_float(util_raw),
                    temperature=_to_float(temp_raw),
                )
            )
        return devices

    @staticmethod
    def _parse_npu_smi_info(stdout: str) -> list[AcceleratorDevice]:
        stdout = stdout or ''
        if 'HUGEPAGES-USAGE' in stdout.upper() and 'HBM-USAGE' in stdout.upper() and 'AICORE' in stdout.upper():
            devices = ServerService._parse_npu_smi_info_v24(stdout)
            if devices:
                return devices

        return ServerService._parse_npu_smi_info_generic(stdout)

    @staticmethod
    def _parse_npu_smi_info_v24(stdout: str) -> list[AcceleratorDevice]:
        lines = stdout.splitlines()
        start_idx = None
        for i, line in enumerate(lines):
            s = line.strip()
            if s.startswith('|') and 'NPU' in s and 'Hugepages-Usage' in s:
                start_idx = i
                break
        if start_idx is None:
            return []

        end_idx = len(lines)
        for i in range(start_idx, len(lines)):
            if 'Process id' in lines[i] or 'Process memory' in lines[i]:
                end_idx = i
                break

        current_npu_id = None
        current_name = None
        current_temp = None
        devices: list[AcceleratorDevice] = []

        for line in lines[start_idx:end_idx]:
            s = line.strip()
            if not (s.startswith('|') and s.endswith('|')):
                continue
            cells = [c.strip() for c in s.strip('|').split('|')]
            if not cells:
                continue
            if any(k in s for k in ('NPU', 'Chip', 'Bus-Id', 'Health')):
                continue

            if len(cells) >= 1:
                m = re.match(r'^(\d+)\s+(.*)$', cells[0])
                if m:
                    current_npu_id = int(m.group(1))
                    current_name = (m.group(2) or '').strip() or None
                    current_temp = None
                    if len(cells) >= 3:
                        nums = re.findall(r'(\d+(?:\.\d+)?)', cells[2])
                        if len(nums) >= 2:
                            try:
                                current_temp = float(nums[1])
                            except Exception:
                                current_temp = None
                    continue

            if current_npu_id is None:
                continue
            if len(cells) < 3:
                continue

            nums = re.findall(r'(\d+(?:\.\d+)?)', cells[2])
            if not nums:
                continue
            try:
                utilization = float(nums[0])
            except Exception:
                utilization = None

            mem_used = None
            mem_total = None
            if len(nums) >= 3:
                try:
                    mem_used = int(float(nums[1]))
                    mem_total = int(float(nums[2]))
                except Exception:
                    mem_used = None
                    mem_total = None

            hbm_used = None
            hbm_total = None
            if len(nums) >= 5:
                try:
                    hbm_used = int(float(nums[-2]))
                    hbm_total = int(float(nums[-1]))
                except Exception:
                    hbm_used = None
                    hbm_total = None

            used_mb = None
            total_mb = None
            if hbm_total and hbm_total > 0 and hbm_used is not None:
                used_mb = hbm_used
                total_mb = hbm_total
            elif mem_total and mem_total > 0 and mem_used is not None:
                used_mb = mem_used
                total_mb = mem_total

            devices.append(
                AcceleratorDevice(
                    index=current_npu_id,
                    name=current_name,
                    mem_total=bytes2human(total_mb * 1024 * 1024) if total_mb is not None else None,
                    mem_used=bytes2human(used_mb * 1024 * 1024) if used_mb is not None else None,
                    mem_free=bytes2human((total_mb - used_mb) * 1024 * 1024)
                    if total_mb is not None and used_mb is not None
                    else None,
                    utilization=utilization,
                    temperature=current_temp,
                )
            )

            current_npu_id = None
            current_name = None
            current_temp = None

        return devices

    @staticmethod
    def _parse_npu_smi_info_generic(stdout: str) -> list[AcceleratorDevice]:
        lines = stdout.splitlines()
        if not lines:
            return []

        pipe_lines = []
        for line in lines:
            s = line.strip()
            if s.startswith('|') and s.endswith('|'):
                pipe_lines.append(s)

        header = None
        for s in pipe_lines:
            parts = [p.strip() for p in s.strip('|').split('|')]
            has_npu = any('NPU' in p.upper() for p in parts)
            has_usage = any('USAGE' in p.upper() for p in parts)
            if has_npu and has_usage:
                header = parts
                break
        if not header:
            return []

        def _find_col(candidates: list[str]):
            for cand in candidates:
                for idx, col in enumerate(header):
                    if cand.upper() in (col or '').upper():
                        return idx
            return None

        id_col = _find_col(['NPU ID', 'NPU'])
        name_col = _find_col(['NAME'])
        mem_col = _find_col(['MEMORY-USAGE', 'MEMORY USAGE', 'HBM-USAGE', 'HBM USAGE'])
        util_col = _find_col(['AICORE-USAGE', 'AICORE USAGE', 'UTIL', 'UTILIZATION'])
        temp_col = _find_col(['TEMP'])

        devices: list[AcceleratorDevice] = []
        for s in pipe_lines:
            parts = [p.strip() for p in s.strip('|').split('|')]
            if len(parts) < len(header):
                continue
            parts = parts[: len(header)]
            if id_col is None:
                continue

            m = re.match(r'^(\d+)(?:\s+(.*))?$', parts[id_col])
            if not m:
                continue
            idx_val = int(m.group(1))
            name_val = None
            if name_col is not None and name_col != id_col:
                name_val = parts[name_col] or None
            else:
                name_val = (m.group(2) or '').strip() or None

            def _to_float(val: str):
                try:
                    return float(re.sub(r'[^0-9.\-]+', '', val))
                except Exception:
                    return None

            mem_used = None
            mem_total = None
            if mem_col is not None:
                mem_str = parts[mem_col]
                nums = re.findall(r'(\d+(?:\.\d+)?)', mem_str)
                if len(nums) >= 2:
                    try:
                        mem_used = int(float(nums[0]))
                        mem_total = int(float(nums[1]))
                    except Exception:
                        mem_used = None
                        mem_total = None
            devices.append(
                AcceleratorDevice(
                    index=idx_val,
                    name=name_val,
                    mem_total=bytes2human(mem_total * 1024 * 1024) if mem_total is not None else None,
                    mem_used=bytes2human(mem_used * 1024 * 1024) if mem_used is not None else None,
                    mem_free=bytes2human((mem_total - mem_used) * 1024 * 1024)
                    if mem_total is not None and mem_used is not None
                    else None,
                    utilization=_to_float(parts[util_col]) if util_col is not None else None,
                    temperature=_to_float(parts[temp_col]) if temp_col is not None else None,
                )
            )
        return devices

    @staticmethod
    def _get_npu_devices() -> list[AcceleratorDevice]:
        exe = shutil.which('npu-smi')
        if not exe:
            for candidate in (
                '/usr/local/Ascend/driver/tools/npu-smi',
                '/usr/local/bin/npu-smi',
                '/usr/bin/npu-smi',
            ):
                if os.path.exists(candidate) and os.access(candidate, os.X_OK):
                    exe = candidate
                    break
        if not exe:
            return []
        try:
            res = subprocess.run(
                [exe, 'info'],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
        except Exception:
            return []
        content = (res.stdout or '').strip()
        if not content:
            return []
        return ServerService._parse_npu_smi_info(content)

    @staticmethod
    async def get_server_monitor_info():
        # CPU信息
        # 获取CPU总核心数
        cpu_num = psutil.cpu_count(logical=True)
        cpu_usage_percent = psutil.cpu_times_percent()
        cpu_used = cpu_usage_percent.user
        cpu_sys = cpu_usage_percent.system
        cpu_free = cpu_usage_percent.idle
        cpu = CpuInfo(cpu_num=cpu_num, used=cpu_used, sys=cpu_sys, free=cpu_free)

        # 内存信息
        memory_info = psutil.virtual_memory()
        memory_total = bytes2human(memory_info.total)
        memory_used = bytes2human(memory_info.used)
        memory_free = bytes2human(memory_info.free)
        memory_usage = memory_info.percent
        mem = MemoryInfo(total=memory_total, used=memory_used, free=memory_free, usage=memory_usage)

        gpu = ServerService._get_nvidia_gpu_devices()
        npu = [] if gpu else ServerService._get_npu_devices()

        # 主机信息
        # 获取主机名
        hostname = socket.gethostname()
        # 获取IP
        computer_ip = socket.gethostbyname(hostname)
        os_name = platform.platform()
        computer_name = platform.node()
        os_arch = platform.machine()
        user_dir = os.path.abspath(os.getcwd())
        sys = SysInfo(
            computer_ip=computer_ip, computer_name=computer_name, os_arch=os_arch, os_name=os_name, user_dir=user_dir
        )

        # python解释器信息
        current_pid = os.getpid()
        current_process = psutil.Process(current_pid)
        python_name = current_process.name()
        python_version = platform.python_version()
        python_home = current_process.exe()
        start_time_stamp = current_process.create_time()
        start_time = time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(start_time_stamp))
        current_time_stamp = time.time()
        difference = current_time_stamp - start_time_stamp
        # 将时间差转换为天、小时和分钟数
        days = int(difference // (24 * 60 * 60))  # 每天的秒数
        hours = int((difference % (24 * 60 * 60)) // (60 * 60))  # 每小时的秒数
        minutes = int((difference % (60 * 60)) // 60)  # 每分钟的秒数
        run_time = f'{days}天{hours}小时{minutes}分钟'
        # 获取当前Python程序的pid
        pid = os.getpid()
        # 获取该进程的内存信息
        current_process_memory_info = psutil.Process(pid).memory_info()
        py = PyInfo(
            name=python_name,
            version=python_version,
            start_time=start_time,
            run_time=run_time,
            home=python_home,
            total=bytes2human(memory_info.available),
            used=bytes2human(current_process_memory_info.rss),
            free=bytes2human(memory_info.available - current_process_memory_info.rss),
            usage=round((current_process_memory_info.rss / memory_info.available) * 100, 2),
        )

        # 磁盘信息
        io = psutil.disk_partitions()
        sys_files = []
        for i in io:
            o = psutil.disk_usage(i.mountpoint)
            disk_data = SysFiles(
                dir_name=i.device,
                sys_type_name=i.fstype,
                type_name='本地固定磁盘（' + i.mountpoint.replace('\\', '') + '）',
                total=bytes2human(o.total),
                used=bytes2human(o.used),
                free=bytes2human(o.free),
                usage=f'{o.percent}%',
            )
            sys_files.append(disk_data)

        result = ServerMonitorModel(
            cpu=cpu,
            gpu=gpu or None,
            npu=npu or None,
            mem=mem,
            sys=sys,
            py=py,
            sys_files=sys_files,
        )

        return result
